// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0133 — Story-1 integration (quickstart §3–§4 shape): the WhatsApp duplex end to
 * end, wiring the REAL WhatsAppAdapter + ChannelDuplexClient over a SIMULATED runtime
 * (the SDK ops + a per-party edge store). Proves:
 *   - inbound: webhook → sig verify → user ID → party_ref → mint → governed turn;
 *   - egress: directive → fetch=claim → adapter.send → Graph → report (provider wamid);
 *   - SC-001 boundary: the runtime ONLY ever receives the keyed party_ref — neither the
 *     user ID nor the phone Meta sends beside it crosses the ingress; only the edge
 *     (the party store → Graph) ever touches the ID, and nothing holds the phone.
 *
 *   - duplicate-wamid dedupe (SC-003): a re-fired webhook (same wamid) sends the same
 *     idempotency_key, which the runtime dedupes → no second governed turn.
 *
 * The channel.ingress/egress audit ROWS are written by the runtime (the send route +
 * the send-result op) and unit/integration-tested there (conversation.test.ts,
 * channel-ops.test.ts, channel-audit-chain-e2e.test.ts). What THIS test proves is that
 * the adapter provides exactly the audit-row INPUTS end to end — the send carries the
 * idempotency_key + edge-attestation, the report carries the provider attestation — all
 * keyed by party_ref, never the user's address.
 */
import { createHmac } from 'crypto';
import { describe, it, expect, jest } from '@jest/globals';
import { derivePartyRef, deriveIdempotencyKey } from '@zarel-ai/channel-port';
import { ChannelDuplexClient, type ChannelOpsClient, type PartyTurnClient } from '../src/duplex-client';
import { WhatsAppAdapter, type WhatsAppAdapterConfig, type WhatsAppSendResult } from '../src/infrastructure/whatsapp/whatsapp-adapter';
import { memoryParties } from './whatsapp-memory-parties';

/** The template methods of a Graph client, for a drive that sends no template. */
const NO_TEMPLATES = {
    sendTemplate: async (): Promise<WhatsAppSendResult> => { throw new Error('unexpected sendTemplate'); },
    submitTemplate: async (): Promise<never> => { throw new Error('unexpected submitTemplate'); },
    templateStatus: async (): Promise<never> => { throw new Error('unexpected templateStatus'); },
};

const APP_SECRET = 'secret';
const K_TENANT = new Uint8Array(32).fill(9);
const RAW_PHONE = '5491123456789';
const USER_ID = 'AR.13491208655302741918';
const CHANNEL = 'mesa-de-ayuda';
const PARTY_REF = derivePartyRef(K_TENANT, 'whatsapp-user-id', USER_ID);
const sign = (b: string): string => 'sha256=' + createHmac('sha256', APP_SECRET).update(b, 'utf8').digest('hex');

const inbound = JSON.stringify({
    entry: [{ changes: [{ value: { contacts: [{ profile: { name: 'Ana' }, wa_id: RAW_PHONE, user_id: USER_ID }], messages: [{ id: 'wamid.IN', from: RAW_PHONE, from_user_id: USER_ID, type: 'text', text: { body: 'quiero pagar' } }] } }] }],
});

interface SimulatedRuntime {
    readonly channelClient: ChannelOpsClient;
    readonly partyClientFor: jest.Mock<(token: string) => PartyTurnClient>;
    readonly seen: {
        sends: Array<{ idempotency_key?: string; header?: string }>;
        turns: unknown[];
        reports: unknown[];
        mintedFor: string[];
    };
    readonly fireDirective: (id: string) => void;
}

/** A simulated runtime that records everything it is told (to assert the PII boundary). */
function simulatedRuntime(): SimulatedRuntime {
    // `sends` = every send attempt (incl. redeliveries); `turns` = the GOVERNED turns
    // actually created (a re-fired idempotency_key dedupes — no second turn), modeling
    // the runtime's FR-C03 ingress dedupe.
    const seen = { sends: [] as Array<{ idempotency_key?: string; header?: string }>, turns: [] as unknown[], reports: [] as unknown[], mintedFor: [] as string[] };
    const seenKeys = new Set<string>();
    let onDirective: ((e: { directive_id: string }) => void) | undefined;

    const channelClient = {
        runtime: {
            channels: {
                mint: jest.fn(async (req: { party_ref: string }) => { seen.mintedFor.push(req.party_ref); return { token: `party.${req.party_ref.slice(0, 6)}`, expires_at: 'x' }; }),
                // The directive the runtime produced addresses the party by its party_ref.
                directive: jest.fn(async () => ({ recipient_ref: PARTY_REF })),
                fetch: jest.fn(async (id: string) => ({ id, lease_token: 'lease-1', channel_name: 'wa', recipient_ref: PARTY_REF, content_ref: 'c', delivery_mode: 'freeform' as const, correlation: { session_key: 's', turn_seq: 1 }, content: 'tu pago vence el 2026-08-01' })),
                markSending: jest.fn(async () => ({ status: 'sending' })),
                report: jest.fn(async (id: string, lease: string, result: unknown) => { seen.reports.push({ id, lease, result }); return { status: 'sent' }; }),
                providerStatus: jest.fn(async () => ({ status: 'sent' })),
                subscribe: jest.fn((cb: (e: { directive_id: string }) => void) => { onDirective = cb; return { close: jest.fn() }; }),
            },
        },
    } as unknown as ChannelOpsClient;

    const opened: Array<{ session_key: string }> = [];
    const partyClientFor = jest.fn((_token: string) => ({
        runtime: {
            conversation: {
                // The runtime mints the key; the party's later messages find the session it opened.
                sessions: {
                    list: jest.fn(async () => opened),
                    create: jest.fn(async () => { opened.unshift({ session_key: 'minted-session' }); return { session_key: 'minted-session' }; }),
                },
                send: jest.fn(async (req: { idempotency_key?: string }, options?: { idempotencyKey?: string }) => {
                    seen.sends.push({ ...req, ...(options?.idempotencyKey !== undefined ? { header: options.idempotencyKey } : {}) });
                    // A redelivery under the same `Idempotency-Key` header is answered with the kept turn — no second turn.
                    if (options?.idempotencyKey !== undefined && seenKeys.has(options.idempotencyKey)) {
                        return { success: true, data: {}, deduplicated: true };
                    }
                    if (options?.idempotencyKey !== undefined) seenKeys.add(options.idempotencyKey);
                    seen.turns.push(req);
                    return { success: true };
                }),
            },
        },
    } as unknown as PartyTurnClient));

    return { channelClient, partyClientFor, seen, fireDirective: (id: string): void => onDirective!({ directive_id: id }) };
}

describe('WhatsApp duplex — Story-1 integration', () => {
    it('drives a full inbound→governed-turn→egress-directive→provider-send→report round-trip', async () => {
        const rt = simulatedRuntime();
        const duplex = new ChannelDuplexClient({ channelClient: rt.channelClient, partyClientFor: rt.partyClientFor });

        // What the Graph client was asked to send.
        const graphSends: Array<{ userId: string; text: string }> = [];
        const config: WhatsAppAdapterConfig = {
            channel_name: CHANNEL,
            appSecret: async () => APP_SECRET,
            graph: async () => ({ ...NO_TEMPLATES, sendText: async (to, text): Promise<WhatsAppSendResult> => { graphSends.push({ userId: 'userId' in to ? to.userId : to.phone, text }); return { outcome: 'accepted' as const, messageId: 'wamid.OUT' }; } }),
            parties: memoryParties(K_TENANT),
            now: () => new Date(),
        };
        const adapter = new WhatsAppAdapter(config, duplex);

        // Wire the adapter as the egress sender, then feed the inbound webhook.
        duplex.startEgress(adapter);
        const ingress = await adapter.handleWebhook(inbound, sign(inbound));
        expect(ingress).toEqual({ accepted: true, wamids: ['wamid.IN'] });

        // Ingress produced exactly one governed turn, keyed by the party_ref (not an address),
        // carrying the FR-C03 dedupe key derived from (channel, wamid) — the runtime enforces
        // it unique per (tenant, channel) so a re-fired wamid never creates a second turn.
        expect(rt.seen.mintedFor).toEqual([PARTY_REF]);
        expect(rt.seen.turns).toEqual([{
            message: 'quiero pagar',
            session_key: 'minted-session',
            idempotency_key: deriveIdempotencyKey(CHANNEL, 'wamid.IN'),
            channel_attestation: {
                signature_verified: true,
                attested_by: 'channel_provider',
                channel_message_id: 'wamid.IN',
            },
        }]);

        // The runtime now produces a directive; the stream delivers its id → egress fires.
        rt.fireDirective('d-1');
        await new Promise((r) => setImmediate(r));

        // The reply went out on the wire to the user ID (edge-resolved), and was
        // reported terminal with the provider's wamid + provider attestation.
        expect(graphSends).toEqual([{ userId: USER_ID, text: 'tu pago vence el 2026-08-01' }]);
        expect(rt.seen.reports).toEqual([{ id: 'd-1', lease: 'lease-1', result: { status: 'accepted', provider_message_id: 'wamid.OUT', attested_by: 'channel_provider' } }]);

        // SC-001 boundary: the runtime NEVER saw an address — only the keyed party_ref.
        const runtimeSaw = JSON.stringify({ mint: rt.seen.mintedFor, turns: rt.seen.turns, reports: rt.seen.reports });
        expect(runtimeSaw).not.toContain('549'); // any fragment of the phone
        expect(runtimeSaw).not.toContain('13491208655302741918'); // any fragment of the user ID
        expect(PARTY_REF).toMatch(/^[0-9a-f]{64}$/);
    });

    it('SC-003: a re-fired webhook (same wamid) dedupes — two sends, ONE governed turn', async () => {
        const rt = simulatedRuntime();
        const duplex = new ChannelDuplexClient({ channelClient: rt.channelClient, partyClientFor: rt.partyClientFor });
        const config: WhatsAppAdapterConfig = {
            channel_name: CHANNEL,
            appSecret: async () => APP_SECRET,
            graph: async () => ({ ...NO_TEMPLATES, sendText: async () => ({ outcome: 'accepted' as const, messageId: 'wamid.OUT' }) }),
            parties: memoryParties(K_TENANT),
            now: () => new Date(),
        };
        const adapter = new WhatsAppAdapter(config, duplex);

        // The provider re-fires the SAME webhook (same wamid) — a normal at-least-once
        // provider retry. The adapter re-ingests both times.
        const first = await adapter.handleWebhook(inbound, sign(inbound));
        const second = await adapter.handleWebhook(inbound, sign(inbound));
        expect(first).toEqual({ accepted: true, wamids: ['wamid.IN'] });
        expect(second).toEqual({ accepted: true, wamids: ['wamid.IN'] });

        // TWO send attempts were made, both carrying the SAME deterministic dedupe key…
        expect(rt.seen.sends).toHaveLength(2);
        const key = deriveIdempotencyKey(CHANNEL, 'wamid.IN');
        expect(rt.seen.sends.map((s) => s.header)).toEqual([key, key]);
        // The body carries the SAME value, derived once: the delivery id the `channel.ingress` record attests.
        expect(rt.seen.sends.map((s) => s.idempotency_key)).toEqual([key, key]);
        // …but the runtime deduped the second → exactly ONE governed turn (SC-003).
        expect(rt.seen.turns).toHaveLength(1);
    });
});

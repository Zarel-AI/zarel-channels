// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { describe, it, expect, jest } from '@jest/globals';
import { ZarelAPIError } from '@zarel-ai/sdk';
import { ChannelDuplexClient, type ChannelOpsClient, type DirectiveSender, type PartyTurnClient } from '../src/duplex-client';

type Channels = ChannelOpsClient['runtime']['channels'];
type Conversation = PartyTurnClient['runtime']['conversation'];

const PARTY = 'a'.repeat(64);
const directive = { id: 'd1', lease_token: 'lease-1', channel_name: 'mesa', recipient_ref: PARTY, content_ref: 'c', delivery_mode: 'freeform' as const, correlation: { session_key: 's', turn_seq: 1 }, content: 'hola' };

function channelOps(over: Record<string, unknown> = {}): ChannelOpsClient {
    return {
        runtime: {
            channels: {
                mint: jest.fn(async () => ({ token: 'party-tok', expires_at: 'x' })),
                directive: jest.fn(async () => ({ recipient_ref: directive.recipient_ref })),
                fetch: jest.fn(async () => directive),
                markSending: jest.fn(async () => ({ status: 'sending' })),
                report: jest.fn(async () => ({ status: 'sent' })),
                providerStatus: jest.fn(async () => ({ status: 'sent' })),
                subscribe: jest.fn(() => ({ close: jest.fn() })),
                ...over,
            },
        },
    } as unknown as ChannelOpsClient;
}

/** The party's sessions as the runtime keeps them: the list answers what is open (newest first), a create mints a key. */
const sessionsOf = (open: Array<{ session_key: string }>, create = jest.fn(async (_i: unknown) => ({ session_key: 'minted-1' }))): { list: jest.Mock; create: jest.Mock } => ({
    list: jest.fn(async () => open),
    create,
});

describe('ChannelDuplexClient', () => {
    describe('ingest (Leg 1)', () => {
        it('mints a party token then posts the message as a governed turn', async () => {
            const mint = jest.fn<Channels['mint']>(async () => ({ token: 'party-tok', expires_at: 'x' }));
            const send = jest.fn<Conversation['send']>(async () => ({}));
            const opened: Array<{ session_key: string }> = [];
            const partyClientFor = jest.fn((_t: string) => ({ runtime: { conversation: { send, sessions: sessionsOf(opened) } } } as unknown as PartyTurnClient));
            const client = new ChannelDuplexClient({ channelClient: channelOps({ mint }), partyClientFor });

            const out = await client.ingest({ partyRef: PARTY, channelName: 'mesa', message: 'hola' });

            expect(mint).toHaveBeenCalledWith({ party_ref: PARTY });
            expect(partyClientFor).toHaveBeenCalledWith('party-tok');
            // No idempotencyKey passed ⇒ the body omits it and no header is handed over (the SDK keys the send itself).
            expect(send).toHaveBeenCalledWith({ message: 'hola', session_key: 'minted-1' }, {});
            expect(out).toEqual({ partyToken: 'party-tok' });
        });

        it('talks on the party\'s newest active session, and opens one only when it has none', async () => {
            const send = jest.fn<Conversation['send']>(async () => ({}));
            const create = jest.fn(async (_i: unknown) => ({ session_key: 'fresh' }));
            const sessions = (open: Array<{ session_key: string }>): PartyTurnClient => ({ runtime: { conversation: { send, sessions: sessionsOf(open, create) } } } as unknown as PartyTurnClient);
            const existing = new ChannelDuplexClient({ channelClient: channelOps(), partyClientFor: (): PartyTurnClient => sessions([{ session_key: 'open-1' }]) });
            await existing.ingest({ partyRef: PARTY, channelName: 'mesa', message: 'hola' });
            expect(send).toHaveBeenLastCalledWith({ message: 'hola', session_key: 'open-1' }, {});
            expect(create).not.toHaveBeenCalled();

            const none = new ChannelDuplexClient({ channelClient: channelOps(), partyClientFor: (): PartyTurnClient => sessions([]) });
            await none.ingest({ partyRef: PARTY, channelName: 'mesa', message: 'hola' });
            expect(create).toHaveBeenCalledWith({ channel_name: 'mesa', rolesSnapshot: [], scope: 'runtime' });
            expect(send).toHaveBeenLastCalledWith({ message: 'hola', session_key: 'fresh' }, {});
        });

        it('sends the one derived key as the Idempotency-Key header AND the body\'s delivery id, with the attestation (B.7)', async () => {
            const send = jest.fn<Conversation['send']>(async () => ({}));
            const opened: Array<{ session_key: string }> = [];
            const partyClientFor = jest.fn((_t: string) => ({ runtime: { conversation: { send, sessions: sessionsOf(opened) } } } as unknown as PartyTurnClient));
            const client = new ChannelDuplexClient({ channelClient: channelOps(), partyClientFor });

            const key = 'f'.repeat(64);
            const attestation = { signature_verified: true, attested_by: 'channel_provider' as const, channel_message_id: 'wamid.Z' };
            await client.ingest({ partyRef: PARTY, channelName: 'mesa', message: 'hola', idempotencyKey: key, attestation });

            // The header dedupes; the body's is the delivery id the `channel.ingress` record attests: one value, in both.
            expect(send).toHaveBeenCalledWith({ message: 'hola', session_key: 'minted-1', idempotency_key: key, channel_attestation: attestation }, { idempotencyKey: key });
        });
    });

    describe('startEgress (Leg 2)', () => {
        interface Run {
            readonly ops: ChannelOpsClient;
            readonly client: ChannelDuplexClient;
            readonly fire: (id: string) => void;
        }

        function run(over: Record<string, unknown> = {}): Run {
            let onDirective!: (e: { directive_id: string }) => void;
            const subscribe = jest.fn((cb: (e: { directive_id: string }) => void) => { onDirective = cb; return { close: jest.fn() }; });
            const ops = channelOps({ subscribe, ...over });
            const client = new ChannelDuplexClient({ channelClient: ops, partyClientFor: (): PartyTurnClient => ({} as PartyTurnClient) });
            return { ops, client, fire: (id: string): void => onDirective({ directive_id: id }) };
        }

        it('on a directive: fetch=claim → sending → send → report accepted (with the provider message id)', async () => {
            const report = jest.fn<Channels['report']>(async () => ({}));
            const { client, ops, fire } = run({ report });
            const sender: DirectiveSender = { send: jest.fn(async () => ({ outcome: 'accepted' as const, provider_message_id: 'wamid.7', attested_by: 'channel_provider' as const })) };
            client.startEgress(sender);
            fire('d1');
            await new Promise((r) => setImmediate(r));

            expect(ops.runtime.channels.fetch).toHaveBeenCalledWith('d1');
            expect(ops.runtime.channels.markSending).toHaveBeenCalledWith('d1', 'lease-1');
            expect(sender.send).toHaveBeenCalledWith(directive);
            expect(report).toHaveBeenCalledWith('d1', 'lease-1', { status: 'accepted', provider_message_id: 'wamid.7', attested_by: 'channel_provider' });
        });

        it('asks a sender that can give one for its hint of the person\'s language, of the party the directive is for, and fetches with it', async () => {
            const { client, ops, fire } = run({});
            const localeHintOf = jest.fn(async (_ref: string) => ({ kind: 'country' as const, value: 'AR' }));
            const sender: DirectiveSender = { send: jest.fn(async () => ({ outcome: 'accepted' as const, attested_by: 'channel_provider' as const })), localeHintOf };
            client.startEgress(sender);
            fire('d1');
            await new Promise((r) => setImmediate(r));
            expect(localeHintOf).toHaveBeenCalledWith(PARTY);
            expect(ops.runtime.channels.fetch).toHaveBeenCalledWith('d1', { kind: 'country', value: 'AR' });
        });

        it('keeps the `sending` lease alive while the provider has not answered, and stops once it has', async () => {
            // A send slower than the lease would otherwise be settled `unknown` by the sweep while it is
            // still in flight, and the definite answer that follows would be lost. Marking `sending`
            // again is the holder's refresh: idempotent, and it moves the lease's heartbeat.
            const markSending = jest.fn<Channels['markSending']>(async () => ({ status: 'sending' }));
            const ops = channelOps({ markSending });
            let onDirective!: (e: { directive_id: string }) => void;
            (ops.runtime.channels.subscribe as unknown as jest.Mock).mockImplementation(((cb: (e: { directive_id: string }) => void): { close: jest.Mock } => {
                onDirective = cb; return { close: jest.fn() };
            }) as never);
            const client = new ChannelDuplexClient({ channelClient: ops, partyClientFor: (): PartyTurnClient => ({} as PartyTurnClient), leaseRefreshMs: 20 });
            let answer!: () => void;
            const sender: DirectiveSender = {
                send: jest.fn(async () => {
                    await new Promise<void>((resolve) => { answer = resolve; });
                    return { outcome: 'accepted' as const, provider_message_id: 'wamid.9', attested_by: 'channel_provider' as const };
                }),
            };
            client.startEgress(sender);
            onDirective({ directive_id: 'd1' });

            await new Promise((r) => setTimeout(r, 90));
            const whileInFlight = markSending.mock.calls.length;
            expect(whileInFlight).toBeGreaterThanOrEqual(3);
            // Every refresh presents the lease its own fetch answered, never one of a later claim.
            expect(new Set(markSending.mock.calls.map((call: unknown[]) => call.join(' ')))).toEqual(new Set(['d1 lease-1']));

            answer();
            await new Promise((r) => setTimeout(r, 60));
            expect(markSending.mock.calls.length).toBe(whileInFlight);
            expect(ops.runtime.channels.report).toHaveBeenCalledWith('d1', 'lease-1', { status: 'accepted', provider_message_id: 'wamid.9', attested_by: 'channel_provider' });
        });

        it('the send is recorded as leaving BEFORE the sender is handed the directive', async () => {
            const order: string[] = [];
            const markSending = jest.fn<Channels['markSending']>(async () => { order.push('sending'); return {}; });
            const { client, fire } = run({ markSending });
            const sender: DirectiveSender = { send: jest.fn(async () => { order.push('send'); return { outcome: 'refused' as const, attested_by: 'channel_provider' as const }; }) };
            client.startEgress(sender);
            fire('d1');
            await new Promise((r) => setImmediate(r));

            expect(order).toEqual(['sending', 'send']);
        });

        it('a send that was not recorded as leaving is never handed to the sender', async () => {
            const markSending = jest.fn<Channels['markSending']>(async () => { throw new Error('409 directive_not_owned'); });
            const { client, fire } = run({ markSending });
            const sender: DirectiveSender = { send: jest.fn(async () => ({ outcome: 'unknown' as const })) };
            const onError = jest.fn();
            client.startEgress(sender, onError);
            fire('d1');
            await new Promise((r) => setImmediate(r));

            expect(sender.send).not.toHaveBeenCalled();
            expect(onError).toHaveBeenCalled();
        });

        it('a refusal is reported failed, attested by whoever refused it', async () => {
            const report = jest.fn<Channels['report']>(async () => ({}));
            const { client, fire } = run({ report });
            const sender: DirectiveSender = { send: jest.fn(async () => ({ outcome: 'refused' as const, attested_by: 'runtime' as const })) };
            client.startEgress(sender);
            fire('d1');
            await new Promise((r) => setImmediate(r));

            expect(report).toHaveBeenCalledWith('d1', 'lease-1', { status: 'failed', attested_by: 'runtime' });
        });

        it('a send the sender cannot settle is reported unknown, never failed', async () => {
            const report = jest.fn<Channels['report']>(async () => ({}));
            const { client, fire } = run({ report });
            const sender: DirectiveSender = { send: jest.fn(async () => ({ outcome: 'unknown' as const })) };
            client.startEgress(sender);
            fire('d1');
            await new Promise((r) => setImmediate(r));

            expect(report).toHaveBeenCalledWith('d1', 'lease-1', { status: 'unknown', attested_by: 'runtime' });
        });

        it('a sender that THROWS after the send was recorded is reported unknown — it may have left — and the error surfaces', async () => {
            const report = jest.fn<Channels['report']>(async () => ({}));
            const { client, fire } = run({ report });
            const sender: DirectiveSender = { send: jest.fn(async () => { throw new Error('socket hang up'); }) };
            const onError = jest.fn();
            client.startEgress(sender, onError);
            fire('d1');
            await new Promise((r) => setImmediate(r));

            expect(report).toHaveBeenCalledWith('d1', 'lease-1', { status: 'unknown', attested_by: 'runtime' });
            expect(onError).toHaveBeenCalled();
        });
    });

    describe('reportProviderStatus', () => {
        it('relays a provider status to the runtime, by directive id', async () => {
            const providerStatus = jest.fn<Channels['providerStatus']>(async () => ({}));
            const client = new ChannelDuplexClient({ channelClient: channelOps({ providerStatus }), partyClientFor: (): PartyTurnClient => ({} as PartyTurnClient) });
            await client.reportProviderStatus('d1', { status: 'delivered', provider_message_id: 'wamid.9' });
            expect(providerStatus).toHaveBeenCalledWith('d1', { status: 'delivered', provider_message_id: 'wamid.9' });
        });
    });
});

describe('a party\'s structured actions', () => {
    const KEY = 'k'.repeat(64);
    function party(act: jest.Mock): { client: ChannelDuplexClient; mint: jest.Mock<Channels['mint']>; partyClientFor: jest.Mock<(t: string) => PartyTurnClient>; send: jest.Mock } {
        const mint = jest.fn<Channels['mint']>(async () => ({ token: 'party-tok', expires_at: '2026-12-18T00:05:00Z' }));
        const send = jest.fn();
        const partyClientFor = jest.fn((_t: string): PartyTurnClient => ({ runtime: { channels: { act }, conversation: { send } } } as unknown as PartyTurnClient));
        return { client: new ChannelDuplexClient({ channelClient: channelOps({ mint }), partyClientFor }), mint, partyClientFor, send };
    }

    it('a link mints the party\'s token and posts the code as its action under the adapter\'s key, never as a turn, and answers what to say back', async () => {
        const act = jest.fn(async (_action: unknown, _options: unknown) => ({ kind: 'link', outcome: 'linked', channel: 'tg', text: 'Linked.' }));
        const { client, mint, partyClientFor, send } = party(act);
        expect(await client.link({ partyRef: 'p'.repeat(64), code: 'C'.repeat(43), idempotencyKey: KEY, localeHint: { kind: 'language', value: 'es' } }))
            .toEqual({ outcome: 'taken', text: 'Linked.' });
        expect(mint).toHaveBeenCalledWith({ party_ref: 'p'.repeat(64) });
        expect(partyClientFor).toHaveBeenCalledWith('party-tok');
        expect(act).toHaveBeenCalledWith({ kind: 'link', code: 'C'.repeat(43), locale_hint_kind: 'language', locale_hint: 'es' }, { idempotencyKey: KEY });
        expect(send).not.toHaveBeenCalled();
    });

    it('a press posts the token its button carried as the party\'s decision, with no locale hint when the transport said none', async () => {
        const act = jest.fn(async (_action: unknown, _options: unknown) => ({ kind: 'approval_decision', outcome: 'approved', text: 'You approved it.' }));
        const { client } = party(act);
        expect(await client.decide({ partyRef: 'p'.repeat(64), action: 'A'.repeat(22), idempotencyKey: KEY })).toEqual({ outcome: 'taken', text: 'You approved it.' });
        expect(act).toHaveBeenCalledWith({ kind: 'approval_decision', action: 'A'.repeat(22) }, { idempotencyKey: KEY });
    });

    it.each(['link_code_invalid', 'party_already_linked', 'action_invalid', 'already_approved', 'expired', 'refused_by_check', 'record_gone', 'world_changed'])(
        'a refusal `%s` is the runtime\'s answer: its sentence is what to say back',
        async (code) => {
            const act = jest.fn(async () => { throw new ZarelAPIError(409, 'conflict', code, 'Dicho de vuelta.'); });
            const { client } = party(act);
            expect(await client.decide({ partyRef: 'p'.repeat(64), action: 'A'.repeat(22), idempotencyKey: KEY })).toEqual({ outcome: 'refused', text: 'Dicho de vuelta.' });
        },
    );

    it.each([
        ['a key whose write is still running', new ZarelAPIError(409, 'conflict', 'idempotent_write_in_progress', 'in progress')],
        ['a runtime that is down', new ZarelAPIError(503, 'unavailable', 'unavailable', 'down')],
        ['no answer', new Error('reset')],
    ])('%s is no answer: it fails, so the provider delivers the action again', async (_case, error) => {
        const act = jest.fn(async () => { throw error; });
        const { client } = party(act);
        await expect(client.link({ partyRef: 'p'.repeat(64), code: 'C'.repeat(43), idempotencyKey: KEY })).rejects.toBe(error);
    });
});

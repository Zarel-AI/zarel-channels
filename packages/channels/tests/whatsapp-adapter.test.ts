// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { createHmac } from 'crypto';
import { describe, it, expect, jest } from '@jest/globals';
import { WHATSAPP_USER_ID_NAMESPACE, derivePartyRef, deriveIdempotencyKey } from '@zarel-ai/channel-port';
import { ZarelAPIError, type ChannelDirectiveContent, type ChannelTemplateState } from '@zarel-ai/sdk';
import {
    WhatsAppAdapter,
    verifyXHubSignature,
    type WhatsAppAdapterConfig,
    type WhatsAppGraphClient,
    type WhatsAppPartyStore,
} from '../src/infrastructure/whatsapp/whatsapp-adapter';
import { WHATSAPP_CLOUD_DESCRIPTOR } from '../src/transport-descriptor';
import { ACCESS_TOKEN_FORM, PHONE_NUMBER_ID_FORM, WABA_ID_FORM } from '../src/infrastructure/whatsapp/whatsapp-graph-client';
import type { ChannelDuplexClient } from '../src/duplex-client';
import { memoryParties } from './whatsapp-memory-parties';

const APP_SECRET = 'app-secret';
const K_TENANT = new Uint8Array(32).fill(7);

function sign(body: string): string {
    return 'sha256=' + createHmac('sha256', APP_SECRET).update(body, 'utf8').digest('hex');
}

const USER_ID = 'AR.13491208655302741918';
const NEW_USER_ID = 'AR.88144022773100559921';
/** A minute after the username fixture's message: inside its window. */
const NOW = new Date(1749416383 * 1000 + 60_000);

/** A Cloud API webhook body whose one change carries `value`. */
const webhook = (value: Record<string, unknown>): string => JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: '102290129340398', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '15550783881', phone_number_id: '106540352242922' }, ...value } }] }],
});

// A user who shares their phone: Meta sends it beside the user ID, and the adapter keys on the ID.
const inboundBody = webhook({
    contacts: [{ profile: { name: 'Ana' }, wa_id: '5491123456789', user_id: USER_ID }],
    messages: [{ from: '5491123456789', from_user_id: USER_ID, id: 'wamid.ABC', type: 'text', timestamp: '1700000000', text: { body: 'hola' } }],
});

// Meta's documented incoming message from a user with a username and no shareable phone: no
// `wa_id`, no `from` (business-scoped-user-ids, "Incoming messages webhooks").
const usernameBody = webhook({
    contacts: [{ profile: { name: 'Sheena Nelson', username: 'realsheenanelson' }, user_id: USER_ID }],
    messages: [{ from_user_id: USER_ID, id: 'wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA=', timestamp: '1749416383', type: 'text', text: { body: 'Does it come in another color?' } }],
});

/** Meta's documented system message for a user whose ID it regenerated. */
const changeBody = (type: 'user_changed_number' | 'user_changed_user_id', previousUserId: string, userId: string): string => webhook({
    messages: [{ id: 'wamid.SYS', timestamp: '1749416390', type: 'system', system: {
        body: `User changed from ${previousUserId} to ${userId}`, user_id: userId, previous_user_id: previousUserId, type,
    } }],
});

const directive = (recipient_ref: string, content = 'x'): ChannelDirectiveContent => ({ id: 'd1', lease_token: 'lease-1', channel_name: 'wa', recipient_ref, content_ref: 'c', delivery_mode: 'freeform' as const, correlation: { session_key: 's', turn_seq: 1 }, content });

/** A Graph client whose every method but the given ones fails the test that reaches it. */
const graphOf = (given: Partial<WhatsAppGraphClient>): WhatsAppGraphClient => ({
    sendText: async (): Promise<never> => { throw new Error('unexpected sendText'); },
    sendTemplate: async (): Promise<never> => { throw new Error('unexpected sendTemplate'); },
    submitTemplate: async (): Promise<never> => { throw new Error('unexpected submitTemplate'); },
    templateStatus: async (): Promise<never> => { throw new Error('unexpected templateStatus'); },
    ...given,
});

function makeAdapter(over: Partial<Omit<WhatsAppAdapterConfig, 'graph'>> & { graph?: Partial<WhatsAppGraphClient> } = {}): { adapter: WhatsAppAdapter; ingest: jest.Mock<ChannelDuplexClient['ingest']>; reportProviderStatus: jest.Mock<ChannelDuplexClient['reportProviderStatus']>; config: WhatsAppAdapterConfig } {
    const { graph = { sendText: jest.fn(async () => ({ outcome: 'accepted' as const, messageId: 'wamid.OUT' })) }, ...rest } = over;
    const ingest = jest.fn<ChannelDuplexClient['ingest']>(async () => ({ partyToken: 't' }));
    const reportProviderStatus = jest.fn<ChannelDuplexClient['reportProviderStatus']>(async () => undefined);
    const duplex = { ingest, reportProviderStatus } as unknown as ChannelDuplexClient;
    const config: WhatsAppAdapterConfig = {
        channel_name: 'mesa-de-ayuda',
        appSecret: async () => APP_SECRET,
        graph: async () => graphOf(graph),
        parties: memoryParties(K_TENANT),
        now: () => NOW,
        ...rest,
    };
    return { adapter: new WhatsAppAdapter(config, duplex), ingest, reportProviderStatus, config };
}

describe('the transport descriptor', () => {
    it('keys a party in the whatsapp-user-id namespace', () => {
        expect(WHATSAPP_CLOUD_DESCRIPTOR.namespace).toBe(WHATSAPP_USER_ID_NAMESPACE);
    });
});

describe('the credential a tenant connects its Meta app with', () => {
    it('is the access token, the tenant\'s own app secret, the number\'s id, its account\'s id and the handshake\'s verify token', () => {
        expect(WHATSAPP_CLOUD_DESCRIPTOR.credential).toEqual([
            { field: 'access_token', role: 'token', form: ACCESS_TOKEN_FORM },
            { field: 'app_secret', role: 'verifier' },
            { field: 'phone_number_id', role: 'setting', form: PHONE_NUMBER_ID_FORM },
            { field: 'waba_id', role: 'setting', form: WABA_ID_FORM },
            { field: 'verify_token', role: 'handshake_verifier' },
        ]);
    });
});

describe('verifyXHubSignature (fail-closed)', () => {
    it('accepts a correct signature', () => {
        expect(verifyXHubSignature(inboundBody, sign(inboundBody), APP_SECRET)).toBe(true);
    });
    it('rejects a missing / malformed header', () => {
        expect(verifyXHubSignature(inboundBody, undefined, APP_SECRET)).toBe(false);
        expect(verifyXHubSignature(inboundBody, 'nope', APP_SECRET)).toBe(false);
    });
    it('rejects a tampered body', () => {
        expect(verifyXHubSignature(inboundBody + ' ', sign(inboundBody), APP_SECRET)).toBe(false);
    });
});

describe('WhatsAppAdapter', () => {
    it('ingress: valid sig → ingests a turn keyed by the party_ref DERIVED from the user ID (no address leaves the edge)', async () => {
        const { adapter, ingest, config } = makeAdapter();
        const res = await adapter.handleWebhook(inboundBody, sign(inboundBody));

        const expectedRef = derivePartyRef(K_TENANT, 'whatsapp-user-id', USER_ID);
        expect(res).toEqual({ accepted: true, wamids: ['wamid.ABC'] });
        // FR-C03: the ingest carries the dedupe key derived from (channel, wamid).
        // B.7: it also carries the provider-attested edge-attestation (the signature just
        // verified) for the channel.ingress audit row — wamid + ISO provider timestamp.
        expect(ingest).toHaveBeenCalledWith({
            partyRef: expectedRef,
            channelName: config.channel_name,
            message: 'hola',
            idempotencyKey: deriveIdempotencyKey(config.channel_name, 'wamid.ABC'),
            attestation: {
                signature_verified: true,
                attested_by: 'channel_provider',
                channel_message_id: 'wamid.ABC',
                provider_timestamp: new Date(1700000000 * 1000).toISOString(),
            },
        });
    });

    it('ingress: the country of a shared number is kept with the party as the transport\'s hint of its language, and the number goes no further', async () => {
        const { adapter, config } = makeAdapter();
        await adapter.handleWebhook(inboundBody, sign(inboundBody));
        const ref = derivePartyRef(K_TENANT, 'whatsapp-user-id', USER_ID);
        expect(await adapter.localeHintOf(ref)).toEqual({ kind: 'country', value: 'AR' });
        expect(JSON.stringify(await config.parties.reachOf(ref))).not.toContain('5491123456789');
    });

    it('ingress: a user whose phone is not shared gives no hint', async () => {
        const { adapter } = makeAdapter();
        await adapter.handleWebhook(usernameBody, sign(usernameBody));
        expect(await adapter.localeHintOf(derivePartyRef(K_TENANT, 'whatsapp-user-id', USER_ID))).toBeNull();
    });

    it('ingress: a message from a user with a username and no phone starts a governed turn for their party', async () => {
        const { adapter, ingest, config } = makeAdapter();
        const res = await adapter.handleWebhook(usernameBody, sign(usernameBody));

        const expectedRef = derivePartyRef(K_TENANT, 'whatsapp-user-id', USER_ID);
        expect(res).toEqual({ accepted: true, wamids: ['wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA='] });
        expect(ingest).toHaveBeenCalledTimes(1);
        expect(ingest).toHaveBeenCalledWith(expect.objectContaining({
            partyRef: expectedRef,
            channelName: config.channel_name,
            message: 'Does it come in another color?',
        }));
        // The party is recorded against the ID it is reached at; the phone is never asked for.
        expect((await config.parties.reachOf(expectedRef))?.userId).toBe(USER_ID);
    });

    it('ingress: the user ID and the phone are one party, so a phone shown or withheld changes nothing', async () => {
        const { adapter, ingest } = makeAdapter();
        await adapter.handleWebhook(inboundBody, sign(inboundBody));
        await adapter.handleWebhook(usernameBody, sign(usernameBody));
        const refs = ingest.mock.calls.map((c) => ((c as unknown[])[0] as { partyRef: string }).partyRef);
        expect(refs).toHaveLength(2);
        expect(refs[0]).toBe(refs[1]);
    });

    it('ingress: every text of a batched body is a turn, in the order Meta sent them', async () => {
        const { adapter, ingest } = makeAdapter();
        const body = webhook({ messages: [
            { from_user_id: USER_ID, id: 'wamid.1', type: 'text', text: { body: 'uno' } },
            { from_user_id: NEW_USER_ID, id: 'wamid.2', type: 'text', text: { body: 'dos' } },
        ] });
        expect(await adapter.handleWebhook(body, sign(body))).toEqual({ accepted: true, wamids: ['wamid.1', 'wamid.2'] });
        expect(ingest.mock.calls.map((c) => ((c as unknown[])[0] as { message: string }).message)).toEqual(['uno', 'dos']);
    });

    // A text the adapter cannot tie to a party is refused, never acknowledged: Meta keeps it as a
    // failed delivery and sends it again, so a message is not answered "accepted" and lost. What came
    // before it, and the body's statuses, are taken; the retry takes them again without effect.
    it.each([
        ['a text with a phone and no user ID', { from: '5491123456789', id: 'wamid.X', type: 'text', text: { body: 'hola' } }],
        ['a text with no sender at all', { id: 'wamid.X', type: 'text', text: { body: 'hola' } }],
        ['a text whose user ID is not one', { from_user_id: '5491123456789', id: 'wamid.X', type: 'text', text: { body: 'hola' } }],
        ['a text with no id', { from_user_id: USER_ID, type: 'text', text: { body: 'hola' } }],
        ['a text with no body', { from_user_id: USER_ID, id: 'wamid.X', type: 'text', text: {} }],
        ['an ID change naming no previous ID', { id: 'wamid.S', type: 'system', system: { type: 'user_changed_user_id', user_id: NEW_USER_ID } }],
        ['a text whose sender is null', { from_user_id: null, id: 'wamid.X', type: 'text', text: { body: 'hola' } }],
        ['a text whose body is null', { from_user_id: USER_ID, id: 'wamid.X', type: 'text', text: null }],
        ['a message that is not an object', null],
    ])('ingress: %s refuses the webhook as unattributable, once what came before it is taken', async (_label, unreadable) => {
        const { adapter, ingest, reportProviderStatus } = makeAdapter();
        const body = webhook({
            messages: [{ from_user_id: USER_ID, id: 'wamid.OK', type: 'text', text: { body: 'bien' } }, unreadable],
            statuses: [{ id: 'wamid.x', status: 'delivered', biz_opaque_callback_data: '42d4c6e9-1a2d-4e3f-9b5a-6b7c3f1c2b9e' }],
        });
        expect(await adapter.handleWebhook(body, sign(body))).toEqual({ accepted: false, refusal: 'unattributable' });
        expect(ingest).toHaveBeenCalledTimes(1);
        expect(ingest).toHaveBeenCalledWith(expect.objectContaining({ message: 'bien' }));
        expect(reportProviderStatus).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['a body that is not JSON', 'not json'],
        ['a body with no entries', JSON.stringify({ object: 'whatsapp_business_account' })],
        ['a body that is null', 'null'],
    ])('ingress: %s is refused as unattributable, never acknowledged', async (_label, body) => {
        const { adapter, ingest } = makeAdapter();
        expect(await adapter.handleWebhook(body, sign(body))).toEqual({ accepted: false, refusal: 'unattributable' });
        expect(ingest).not.toHaveBeenCalled();
    });

    it('ingress: an ID change it cannot read stops the messages after it, so a text from the new ID never starts a party of its own', async () => {
        const { adapter, ingest } = makeAdapter();
        await adapter.handleWebhook(usernameBody, sign(usernameBody));
        const body = webhook({ messages: [
            { id: 'wamid.SYS', type: 'system', system: { type: 'user_changed_number', user_id: NEW_USER_ID, previous_user_id: 'not-an-id' } },
            { from_user_id: NEW_USER_ID, id: 'wamid.NEW', type: 'text', text: { body: 'hola' } },
        ] });
        expect(await adapter.handleWebhook(body, sign(body))).toEqual({ accepted: false, refusal: 'unattributable' });
        expect(ingest).toHaveBeenCalledTimes(1);
    });

    it('ingress: a `messages` that is not a list is refused, never read as no messages', async () => {
        const { adapter, ingest } = makeAdapter();
        const body = webhook({ messages: { from_user_id: USER_ID, id: 'wamid.X', type: 'text', text: { body: 'hola' } } });
        expect(await adapter.handleWebhook(body, sign(body))).toEqual({ accepted: false, refusal: 'unattributable' });
        expect(ingest).not.toHaveBeenCalled();
    });

    it('ingress: a system message whose `system` is null is not an ID change, and throws nothing', async () => {
        const { adapter } = makeAdapter();
        const body = webhook({ messages: [{ id: 'wamid.S', type: 'system', system: null }], statuses: null });
        expect(await adapter.handleWebhook(body, sign(body))).toEqual({ accepted: true, wamids: [] });
    });

    it('ingress: a text from the replaced ID after the change does not move the party back to it', async () => {
        const sendText = jest.fn<WhatsAppGraphClient['sendText']>(async () => ({ outcome: 'accepted' as const, messageId: 'wamid.OUT' }));
        const { adapter, ingest } = makeAdapter({ graph: { sendText } });
        await adapter.handleWebhook(usernameBody, sign(usernameBody));
        const body = webhook({ messages: [
            { id: 'wamid.SYS', type: 'system', system: { type: 'user_changed_number', user_id: NEW_USER_ID, previous_user_id: USER_ID } },
            { from_user_id: USER_ID, id: 'wamid.LATE', type: 'text', text: { body: 'enviado antes del cambio' } },
        ] });
        await adapter.handleWebhook(body, sign(body));
        const party = ((ingest.mock.calls[0] as unknown[])[0] as { partyRef: string }).partyRef;
        expect(((ingest.mock.calls[1] as unknown[])[0] as { partyRef: string }).partyRef).toBe(party);
        await adapter.send(directive(party));
        expect(sendText).toHaveBeenCalledWith({ userId: NEW_USER_ID }, 'x', 'd1');
    });

    it('ingress: a change Meta retries after a later one changes nothing, so the party is not sent back to a superseded ID', async () => {
        const THIRD = 'AR.55500011122233344455';
        const sendText = jest.fn<WhatsAppGraphClient['sendText']>(async () => ({ outcome: 'accepted' as const, messageId: 'wamid.OUT' }));
        const { adapter, ingest } = makeAdapter({ graph: { sendText } });
        await adapter.handleWebhook(usernameBody, sign(usernameBody));
        const first = changeBody('user_changed_number', USER_ID, NEW_USER_ID);
        const second = changeBody('user_changed_user_id', NEW_USER_ID, THIRD);
        await adapter.handleWebhook(first, sign(first));
        await adapter.handleWebhook(second, sign(second));
        await adapter.handleWebhook(first, sign(first)); // Meta's retry of the first change
        const party = ((ingest.mock.calls[0] as unknown[])[0] as { partyRef: string }).partyRef;
        await adapter.send(directive(party));
        expect(sendText).toHaveBeenCalledWith({ userId: THIRD }, 'x', 'd1');
    });

    it('ingress: a text from the new ID that arrives before its change is a party of its own until the change joins the ID to the first', async () => {
        const { adapter, ingest } = makeAdapter();
        await adapter.handleWebhook(usernameBody, sign(usernameBody));
        const body = webhook({ messages: [
            { from_user_id: NEW_USER_ID, id: 'wamid.EARLY', type: 'text', text: { body: 'antes' } },
            { id: 'wamid.SYS', type: 'system', system: { type: 'user_changed_user_id', user_id: NEW_USER_ID, previous_user_id: USER_ID } },
            { from_user_id: NEW_USER_ID, id: 'wamid.AFTER', type: 'text', text: { body: 'después' } },
        ] });
        await adapter.handleWebhook(body, sign(body));
        const refs = ingest.mock.calls.map((c) => ((c as unknown[])[0] as { partyRef: string }).partyRef);
        expect(refs[1]).toBe(derivePartyRef(K_TENANT, 'whatsapp-user-id', NEW_USER_ID));
        expect(refs[2]).toBe(refs[0]);
    });

    it.each(['user_changed_number', 'user_changed_user_id'] as const)(
        'ingress: after %s the new ID is the same party, its turn the same session, and a reply goes to the new ID', async (type) => {
            const sendText = jest.fn<WhatsAppGraphClient['sendText']>(async () => ({ outcome: 'accepted' as const, messageId: 'wamid.OUT' }));
            const { adapter, ingest } = makeAdapter({ graph: { sendText } });
            await adapter.handleWebhook(usernameBody, sign(usernameBody));
            const change = changeBody(type, USER_ID, NEW_USER_ID);
            expect(await adapter.handleWebhook(change, sign(change))).toEqual({ accepted: true, wamids: [] });
            const after = webhook({ messages: [{ from_user_id: NEW_USER_ID, id: 'wamid.NEW', type: 'text', text: { body: 'nuevo número' } }] });
            await adapter.handleWebhook(after, sign(after));

            const calls = ingest.mock.calls.map((c) => (c as unknown[])[0] as { partyRef: string; channelName: string });
            expect(calls).toHaveLength(2);
            expect(calls[1]!.partyRef).toBe(calls[0]!.partyRef);
            expect(calls[1]!.channelName).toBe(calls[0]!.channelName);
            await adapter.send(directive(calls[0]!.partyRef));
            expect(sendText).toHaveBeenCalledWith({ userId: NEW_USER_ID }, 'x', 'd1');
        });

    it('ingress: an ID change and a text from the new ID in one body are one party', async () => {
        const { adapter, ingest } = makeAdapter();
        await adapter.handleWebhook(usernameBody, sign(usernameBody));
        const body = webhook({ messages: [
            { id: 'wamid.SYS', type: 'system', system: { type: 'user_changed_user_id', user_id: NEW_USER_ID, previous_user_id: USER_ID } },
            { from_user_id: NEW_USER_ID, id: 'wamid.NEW', type: 'text', text: { body: 'hola' } },
        ] });
        await adapter.handleWebhook(body, sign(body));
        const refs = ingest.mock.calls.map((c) => ((c as unknown[])[0] as { partyRef: string }).partyRef);
        expect(refs[1]).toBe(refs[0]);
    });

    it('ingress: a change from an ID the edge never saw carries nothing, and the new ID is a party of its own', async () => {
        const { adapter, ingest } = makeAdapter();
        const change = changeBody('user_changed_number', USER_ID, NEW_USER_ID);
        expect(await adapter.handleWebhook(change, sign(change))).toEqual({ accepted: true, wamids: [] });
        const after = webhook({ messages: [{ from_user_id: NEW_USER_ID, id: 'wamid.NEW', type: 'text', text: { body: 'hola' } }] });
        await adapter.handleWebhook(after, sign(after));
        expect(ingest).toHaveBeenCalledWith(expect.objectContaining({ partyRef: derivePartyRef(K_TENANT, 'whatsapp-user-id', NEW_USER_ID) }));
    });

    // `regulatory.md` §3: a decision is never text the model interprets. A tap on an interactive
    // button or list row — the shape a structured approval action will arrive in — is handled by
    // code or not at all; it never reaches the model as a turn's message.
    it.each([
        ['an interactive button reply', { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'approve:ar-1:tok', title: 'Approve' } } }],
        ['an interactive list reply', { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'reject:ar-1:tok', title: 'Reject' } } }],
        ['a template quick-reply button', { type: 'button', button: { payload: 'approve:ar-1:tok', text: 'Approve' } }],
    ])('ingress: %s never reaches the model as a turn', async (_label, shape) => {
        const { adapter, ingest } = makeAdapter();
        const body = JSON.stringify({ entry: [{ changes: [{ value: { messages: [
            { id: 'wamid.TAP', from_user_id: USER_ID, timestamp: '1700000000', ...shape },
        ] } }] }] });
        const res = await adapter.handleWebhook(body, sign(body));
        expect(res).toEqual({ accepted: true, wamids: [] });
        expect(ingest).not.toHaveBeenCalled();
    });

    it('ingress: a BAD signature is rejected fail-closed — no runtime call', async () => {
        const { adapter, ingest } = makeAdapter();
        const res = await adapter.handleWebhook(inboundBody, 'sha256=deadbeef');
        expect(res).toEqual({ accepted: false, refusal: 'signature' });
        expect(ingest).not.toHaveBeenCalled();
    });

    it('ingress: a status for a message the adapter sent is reported by the directive id it echoes, with no turn', async () => {
        const { adapter, ingest, reportProviderStatus } = makeAdapter();
        const statusBody = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [
            { id: 'wamid.x', status: 'delivered', timestamp: '1700000000', biz_opaque_callback_data: '42d4c6e9-1a2d-4e3f-9b5a-6b7c3f1c2b9e' },
        ] } }] }] });
        const res = await adapter.handleWebhook(statusBody, sign(statusBody));
        expect(res).toEqual({ accepted: true, wamids: [] });
        expect(ingest).not.toHaveBeenCalled();
        expect(reportProviderStatus).toHaveBeenCalledWith('42d4c6e9-1a2d-4e3f-9b5a-6b7c3f1c2b9e', { status: 'delivered', provider_message_id: 'wamid.x', provider_timestamp: '2023-11-14T22:13:20.000Z' });
    });

    it('ingress: a status naming no directive, or of a kind outside sent/delivered/read/failed, is not reported', async () => {
        const { adapter, reportProviderStatus } = makeAdapter();
        const statusBody = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [
            { id: 'wamid.x', status: 'delivered' },
            { id: 'wamid.y', status: 'warning', biz_opaque_callback_data: 'd-1' },
        ] } }] }] });
        const res = await adapter.handleWebhook(statusBody, sign(statusBody));
        expect(res).toEqual({ accepted: true, wamids: [] });
        expect(reportProviderStatus).not.toHaveBeenCalled();
    });

    it('ingress: a status whose callback data is not a directive id, or names no directive of this channel, does not stop the batch', async () => {
        // The same number can be used by another system that sets its own callback data, and a
        // directive can be gone. Such a status is not this runtime's: skipped, and the rest reported.
        const live = '3f1c2b9e-8a4d-4c6e-9b1a-2d3e4f5a6b7c';
        const gone = '9b1a2d3e-4f5a-4c6e-8a4d-3f1c2b9e6b7c';
        const other = 'a8d4c6e9-1a2d-4e3f-9b5a-6b7c3f1c2b9e';
        const { adapter, reportProviderStatus } = makeAdapter();
        reportProviderStatus.mockImplementation((async (directiveId: string) => {
            if (directiveId === gone) throw new ZarelAPIError(404, 'not_found', 'not_found', 'gone');
            if (directiveId === other) throw new ZarelAPIError(403, 'forbidden', 'forbidden', 'another channel');
            return undefined;
        }) as never);
        const statusBody = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [
            { id: 'wamid.a', status: 'delivered', biz_opaque_callback_data: 'crm-ticket-77' },
            { id: 'wamid.b', status: 'delivered', biz_opaque_callback_data: gone },
            { id: 'wamid.c', status: 'read', biz_opaque_callback_data: other },
            { id: 'wamid.d', status: 'sent', biz_opaque_callback_data: live },
        ] } }] }] });
        expect(await adapter.handleWebhook(statusBody, sign(statusBody))).toEqual({ accepted: true, wamids: [] });
        expect(reportProviderStatus.mock.calls.map((c) => (c as unknown[])[0])).toEqual([gone, other, live]);
    });

    it('ingress: a status the runtime could not take for another reason fails the webhook, so the provider retries it', async () => {
        const { adapter, reportProviderStatus } = makeAdapter();
        reportProviderStatus.mockImplementation((async () => {
            throw new ZarelAPIError(503, 'unavailable', 'unavailable', 'down');
        }) as never);
        const statusBody = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [
            { id: 'wamid.d', status: 'sent', biz_opaque_callback_data: '3f1c2b9e-8a4d-4c6e-9b1a-2d3e4f5a6b7c' },
        ] } }] }] });
        await expect(adapter.handleWebhook(statusBody, sign(statusBody))).rejects.toThrow();
    });

    it('ingress: a status on a forged signature is never reported', async () => {
        const { adapter, reportProviderStatus } = makeAdapter();
        const statusBody = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.x', status: 'failed', biz_opaque_callback_data: 'd-1' }] } }] }] });
        expect(await adapter.handleWebhook(statusBody, 'sha256=deadbeef')).toEqual({ accepted: false, refusal: 'signature' });
        expect(reportProviderStatus).not.toHaveBeenCalled();
    });

    it('egress: resolves the user ID the party is reached at → Graph send with the directive id as callback data → provider-attested wamid', async () => {
        const sendText = jest.fn<WhatsAppGraphClient['sendText']>(async () => ({ outcome: 'accepted' as const, messageId: 'wamid.SENT' }));
        const parties = memoryParties();
        const r = await parties.introduce(USER_ID);
        await parties.recordInbound(r, NOW);
        const { adapter } = makeAdapter({ graph: { sendText }, parties });
        const out = await adapter.send(directive(r, 'tu pago vence'));

        expect(sendText).toHaveBeenCalledWith({ userId: USER_ID }, 'tu pago vence', 'd1');
        expect(out).toEqual({ outcome: 'accepted', provider_message_id: 'wamid.SENT', attested_by: 'channel_provider' });
    });

    it('egress: a party the edge holds no user ID for is a runtime refusal — nothing left', async () => {
        const sendText = jest.fn<WhatsAppGraphClient['sendText']>(async () => ({ outcome: 'accepted' as const, messageId: 'x' }));
        const { adapter } = makeAdapter({ graph: { sendText } });
        const out = await adapter.send(directive('r'));
        expect(out).toEqual({ outcome: 'refused', attested_by: 'runtime' });
        expect(sendText).not.toHaveBeenCalled();
    });

    describe('the 24-hour customer service window (a send outside it never leaves as freeform text)', () => {
        const DAY = 24 * 60 * 60 * 1000;
        const setup = (now: { at: Date }): ReturnType<typeof makeAdapter> & { sendText: jest.Mock<WhatsAppGraphClient['sendText']> } => {
            const sendText = jest.fn<WhatsAppGraphClient['sendText']>(async () => ({ outcome: 'accepted' as const, messageId: 'wamid.OUT' }));
            const made = makeAdapter({ graph: { sendText }, now: () => now.at });
            return { ...made, sendText };
        };
        const party = (ingest: { mock: { calls: unknown[][] } }): string => (ingest.mock.calls[0]![0] as { partyRef: string }).partyRef;

        it('sends up to 24 hours after the user last wrote, and refuses after, writing nothing', async () => {
            const now = { at: NOW };
            const { adapter, ingest, sendText } = setup(now);
            await adapter.handleWebhook(usernameBody, sign(usernameBody));
            const wrote = new Date(1749416383 * 1000);
            now.at = new Date(wrote.getTime() + DAY);
            expect((await adapter.send(directive(party(ingest)))).outcome).toBe('accepted');
            now.at = new Date(wrote.getTime() + DAY + 1);
            expect(await adapter.send(directive(party(ingest)))).toEqual({ outcome: 'refused', attested_by: 'runtime', reason: 'outside_window' });
            expect(sendText).toHaveBeenCalledTimes(1);
        });

        it('a party that never wrote is refused, even when the edge knows its ID', async () => {
            const parties = memoryParties(K_TENANT);
            const r = await parties.introduce(USER_ID);
            const { adapter, sendText } = setup({ at: NOW });
            const out = await new WhatsAppAdapter({ ...adapter['config'], parties }, { } as unknown as ChannelDuplexClient).send(directive(r));
            expect(out).toEqual({ outcome: 'refused', attested_by: 'runtime', reason: 'outside_window' });
            expect(sendText).not.toHaveBeenCalled();
        });

        it('a send to an address from a record has no window open: it fails `outside_window` and nothing reaches the Graph client', async () => {
            const { adapter, sendText } = setup({ at: NOW });
            const out = await adapter.send({ ...directive('record-digest'), recipient_address: '+5491155550000' });
            expect(out).toEqual({ outcome: 'refused', attested_by: 'runtime', reason: 'outside_window' });
            expect(sendText).not.toHaveBeenCalled();
        });

        it('a newer message reopens the window; a retried older one does not shorten it', async () => {
            const now = { at: NOW };
            const { adapter, ingest, sendText } = setup(now);
            await adapter.handleWebhook(usernameBody, sign(usernameBody));
            now.at = new Date((1749416383 + 3 * 3600) * 1000);
            const later = webhook({ messages: [{ from_user_id: USER_ID, id: 'wamid.L', type: 'text', timestamp: String(1749416383 + 2 * 3600), text: { body: 'otra vez' } }] });
            await adapter.handleWebhook(later, sign(later));
            await adapter.handleWebhook(usernameBody, sign(usernameBody)); // Meta's retry of the first
            now.at = new Date((1749416383 + 2 * 3600) * 1000 + DAY);
            expect((await adapter.send(directive(party(ingest)))).outcome).toBe('accepted');
            expect(sendText).toHaveBeenCalledTimes(1);
        });

        it('a provider timestamp in the future is read as now, so it cannot stretch the window', async () => {
            const now = { at: NOW };
            const { adapter, ingest, sendText } = setup(now);
            const future = webhook({ messages: [{ from_user_id: USER_ID, id: 'wamid.F', type: 'text', timestamp: String(1749416383 + 30 * 86400), text: { body: 'x' } }] });
            await adapter.handleWebhook(future, sign(future));
            now.at = new Date(NOW.getTime() + DAY + 1);
            expect(await adapter.send(directive(party(ingest)))).toEqual({ outcome: 'refused', attested_by: 'runtime', reason: 'outside_window' });
            expect(sendText).not.toHaveBeenCalled();
        });
    });

    it.each([
        [{ outcome: 'refused' as const }, { outcome: 'refused', attested_by: 'channel_provider' }],
        [{ outcome: 'unknown' as const }, { outcome: 'unknown' }],
    ])('egress: the Graph client\'s %o is passed on as %o', async (graphResult, expected) => {
        const parties = memoryParties();
        const r = await parties.introduce(USER_ID);
        await parties.recordInbound(r, NOW);
        const { adapter } = makeAdapter({ graph: { sendText: async () => graphResult }, parties });
        const out = await adapter.send(directive(r));
        expect(out).toEqual(expected);
    });
});

describe('WhatsAppAdapter — templates', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const tpl = (over: Record<string, unknown> = {}): NonNullable<ChannelDirectiveContent['template']> => ({ id: 'recordatorio-pago', version: 2, locale: 'en', locale_source: 'canonical', approval: 'approved', category: 'utility', parameters: [{ name: 'monto', value: '10' }], ...over } as NonNullable<ChannelDirectiveContent['template']>);
    const withTemplate = (d: ChannelDirectiveContent, template: ChannelDirectiveContent['template']): ChannelDirectiveContent => ({ ...d, delivery_mode: 'template', ...(template !== undefined ? { template } : {}) });
    const accepted = { outcome: 'accepted' as const, messageId: 'wamid.T' };

    const reachedAdapter = async (graph: Partial<WhatsAppGraphClient>, lastInbound: Date | null): Promise<{ adapter: WhatsAppAdapter; ref: string }> => {
        const parties = memoryParties();
        const ref = await parties.introduce(USER_ID);
        if (lastInbound !== null) await parties.recordInbound(ref, lastInbound);
        return { adapter: makeAdapter({ graph, parties }).adapter, ref };
    };

    it('inside the window a directive that names a template is sent as freeform text, whatever the template\'s state', async () => {
        const sendText = jest.fn<WhatsAppGraphClient['sendText']>(async () => accepted);
        const { adapter, ref } = await reachedAdapter({ sendText }, NOW);
        const out = await adapter.send(withTemplate(directive(ref, 'hola, 10'), tpl({ approval: 'pending' })));
        expect(out.outcome).toBe('accepted');
        expect(sendText).toHaveBeenCalledWith({ userId: USER_ID }, 'hola, 10', 'd1');
    });

    it('outside the window an approved template goes as that template, under the name derived from its id and version', async () => {
        const sendTemplate = jest.fn<WhatsAppGraphClient['sendTemplate']>(async () => accepted);
        const { adapter, ref } = await reachedAdapter({ sendTemplate }, new Date(NOW.getTime() - 2 * DAY));
        const out = await adapter.send(withTemplate(directive(ref), tpl()));
        expect(out).toEqual({ outcome: 'accepted', provider_message_id: 'wamid.T', attested_by: 'channel_provider' });
        expect(sendTemplate).toHaveBeenCalledWith({ userId: USER_ID }, { name: 'recordatorio_pago_v2', language: 'en_US', parameters: [{ name: 'monto', value: '10' }] }, 'd1');
    });

    it('a person who never wrote is reached at the record\'s address with the approved template, and the party store is not asked', async () => {
        const sendTemplate = jest.fn<WhatsAppGraphClient['sendTemplate']>(async () => accepted);
        const reachOf = jest.fn<WhatsAppPartyStore['reachOf']>();
        const { adapter } = makeAdapter({ graph: { sendTemplate }, parties: { ...memoryParties(), reachOf } });
        const out = await adapter.send({ ...withTemplate(directive('record-digest'), tpl()), recipient_address: '+5491155550000' });
        expect(out.outcome).toBe('accepted');
        expect(sendTemplate).toHaveBeenCalledWith({ phone: '+5491155550000' }, expect.objectContaining({ name: 'recordatorio_pago_v2' }), 'd1');
        expect(reachOf).not.toHaveBeenCalled();
    });

    it.each(['pending', 'paused', 'rejected'] as const)('outside the window a template that is %s is template_not_approved, and nothing is sent', async (approval) => {
        const sendTemplate = jest.fn<WhatsAppGraphClient['sendTemplate']>(async () => accepted);
        const { adapter } = makeAdapter({ graph: { sendTemplate } });
        const out = await adapter.send({ ...withTemplate(directive('record-digest'), tpl({ approval })), recipient_address: '+5491155550000' });
        expect(out).toEqual({ outcome: 'refused', attested_by: 'runtime', reason: 'template_not_approved' });
        expect(sendTemplate).not.toHaveBeenCalled();
    });

    it('outside the window with no template is outside_window', async () => {
        const { adapter } = makeAdapter({});
        const out = await adapter.send({ ...directive('record-digest'), recipient_address: '+5491155550000' });
        expect(out).toEqual({ outcome: 'refused', attested_by: 'runtime', reason: 'outside_window' });
    });

    it.each([
        [{ outcome: 'refused' as const }, { outcome: 'refused', attested_by: 'channel_provider' }],
        [{ outcome: 'unknown' as const }, { outcome: 'unknown' }],
    ])('the Graph client\'s %o for a template is passed on as %o', async (result, expected) => {
        const { adapter } = makeAdapter({ graph: { sendTemplate: async () => result } });
        expect(await adapter.send({ ...withTemplate(directive('record-digest'), tpl()), recipient_address: '+5491155550000' })).toEqual(expected);
    });

    describe('syncTemplates', () => {
        const state = (over: { approval?: string; submitted?: boolean } = {}): ChannelTemplateState => ({ template_id: 'recordatorio-pago', version: 2, variables: [{ name: 'monto', example: '10' }], category: 'utility', locales: [{ locale: 'en', body: 'Hola {{monto}}', approval: over.approval ?? 'pending', submitted: over.submitted ?? false }] } as ChannelTemplateState);
        const syncOf = (templates: ChannelTemplateState[], graph: Partial<WhatsAppGraphClient>): { sync: () => Promise<void>; report: jest.Mock<ChannelDuplexClient['reportTemplateApproval']> } => {
            const report = jest.fn<ChannelDuplexClient['reportTemplateApproval']>(async () => undefined);
            const duplex = { templates: async () => ({ templates }), reportTemplateApproval: report } as unknown as ChannelDuplexClient;
            const adapter = new WhatsAppAdapter({ ...makeAdapter({ graph }).config }, duplex);
            return { sync: async (): Promise<void> => { await adapter.syncTemplates(); }, report };
        };

        it('submits a version the provider was never asked about, under its derived name, and reports it pending with the provider\'s id', async () => {
            const submitTemplate = jest.fn<WhatsAppGraphClient['submitTemplate']>(async () => ({ outcome: 'known', status: 'pending', providerTemplateId: '999' }));
            const { sync, report } = syncOf([state({})], { submitTemplate });
            await sync();
            expect(submitTemplate).toHaveBeenCalledWith({ name: 'recordatorio_pago_v2', language: 'en_US', category: 'utility', body: 'Hola {{monto}}', variables: [{ name: 'monto', example: '10' }] });
            expect(report).toHaveBeenCalledWith('recordatorio-pago', 2, { locale: 'en', status: 'pending', provider_template_id: '999' });
        });

        it('a submission the provider refuses is read back first, since it may already hold the template, and is rejected only when it does not', async () => {
            const held = syncOf([state({})], { submitTemplate: async () => ({ outcome: 'refused' }), templateStatus: async () => ({ outcome: 'known', status: 'approved', providerTemplateId: '7' }) });
            await held.sync();
            expect(held.report).toHaveBeenCalledWith('recordatorio-pago', 2, { locale: 'en', status: 'approved', provider_template_id: '7' });
            const none = syncOf([state({})], { submitTemplate: async () => ({ outcome: 'refused' }), templateStatus: async () => ({ outcome: 'unknown_template' }) });
            await none.sync();
            expect(none.report).toHaveBeenCalledWith('recordatorio-pago', 2, { locale: 'en', status: 'rejected' });
        });

        it('a submission that gets no answer reports nothing and is left for the next pass', async () => {
            const { sync, report } = syncOf([state({})], { submitTemplate: async () => ({ outcome: 'unknown' }) });
            await sync();
            expect(report).not.toHaveBeenCalled();
        });

        it('reads the state of a version already asked about, and reports only a change', async () => {
            const submitTemplate = jest.fn<WhatsAppGraphClient['submitTemplate']>();
            const changed = syncOf([state({ submitted: true, approval: 'pending' })], { submitTemplate, templateStatus: async () => ({ outcome: 'known', status: 'approved', providerTemplateId: '7' }) });
            await changed.sync();
            expect(changed.report).toHaveBeenCalledWith('recordatorio-pago', 2, { locale: 'en', status: 'approved', provider_template_id: '7' });
            const same = syncOf([state({ submitted: true, approval: 'approved' })], { submitTemplate, templateStatus: async () => ({ outcome: 'known', status: 'approved', providerTemplateId: '7' }) });
            await same.sync();
            expect(same.report).not.toHaveBeenCalled();
            expect(submitTemplate).not.toHaveBeenCalled();
        });

        it('touches the provider not at all when the channel declares no template', async () => {
            const { sync, report } = syncOf([], {});
            await sync();
            expect(report).not.toHaveBeenCalled();
        });
    });

    describe('the template status webhook', () => {
        const update = (value: Record<string, unknown>): string => JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '1', changes: [{ field: 'message_template_status_update', value }] }] });
        const adapterWith = (templates: ChannelTemplateState[]): { adapter: WhatsAppAdapter; report: jest.Mock<ChannelDuplexClient['reportTemplateApproval']> } => {
            const report = jest.fn<ChannelDuplexClient['reportTemplateApproval']>(async () => undefined);
            const duplex = { templates: async () => ({ templates }), reportTemplateApproval: report, reportProviderStatus: async () => undefined, ingest: async () => undefined } as unknown as ChannelDuplexClient;
            return { adapter: new WhatsAppAdapter({ ...makeAdapter({}).config }, duplex), report };
        };
        const held = [{ template_id: 'recordatorio-pago', version: 2, variables: [], locales: [{ locale: 'en', body: 'b', approval: 'pending', submitted: true }] }] as unknown as ChannelTemplateState[];

        it.each<[string, 'approved' | 'rejected' | 'paused' | 'pending']>([['APPROVED', 'approved'], ['REJECTED', 'rejected'], ['DISABLED', 'rejected'], ['PAUSED', 'paused'], ['PENDING', 'pending']])('a %s update of a template it submitted is written as %s', async (event, status) => {
            const { adapter, report } = adapterWith(held);
            const body = update({ event, message_template_name: 'recordatorio_pago_v2', message_template_language: 'en_US', message_template_id: 555 });
            expect(await adapter.handleWebhook(body, sign(body))).toEqual({ accepted: true, wamids: [] });
            expect(report).toHaveBeenCalledWith('recordatorio-pago', 2, { locale: 'en', status, provider_template_id: '555' });
        });

        it('an update of a template that is none of the channel\'s, or of a kind that decides no send, writes nothing', async () => {
            const { adapter, report } = adapterWith(held);
            for (const value of [{ event: 'APPROVED', message_template_name: 'someone_elses_v1', message_template_language: 'en_US' }, { event: 'FLAGGED', message_template_name: 'recordatorio_pago_v2', message_template_language: 'en_US' }, { event: 'APPROVED' }]) {
                const body = update(value);
                await adapter.handleWebhook(body, sign(body));
            }
            expect(report).not.toHaveBeenCalled();
        });

        it('an unsigned update is refused before the runtime is asked anything', async () => {
            const { adapter, report } = adapterWith(held);
            const body = update({ event: 'APPROVED', message_template_name: 'recordatorio_pago_v2' });
            expect(await adapter.handleWebhook(body, 'sha256=00')).toEqual({ accepted: false, refusal: 'signature' });
            expect(report).not.toHaveBeenCalled();
        });
    });
});

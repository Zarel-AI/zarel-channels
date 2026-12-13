// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The Telegram adapter: the secret token is checked before anything is read, only a private person's text is a turn, a
 * party is keyed by the user id and nothing of Telegram's crosses to the runtime but the keyed `party_ref`, and a reply
 * goes where the party was last heard from and is never sent twice.
 */
import { describe, it, expect, jest } from '@jest/globals';
import { TELEGRAM_USER_ID_NAMESPACE, NonAddressStringSchema, derivePartyRef, deriveIdempotencyKey } from '@zarel-ai/channel-port';
import type { ChannelDirectiveContent } from '@zarel-ai/sdk';
import type { ChannelDuplexClient, PartyLocaleHint } from '../../src/duplex-client';
import { TelegramAdapter, type TelegramAdapterConfig, type TelegramPartyStore } from '../../src/infrastructure/telegram/telegram-adapter';
import type { TelegramBotClient, TelegramSendResult } from '../../src/infrastructure/telegram/telegram-bot-client';

const SECRET = 'webhook_secret-1';
const K_TENANT = new Uint8Array(32).fill(7);
const USER = '7000000001';
const CHANNEL = 'pizzeria';
const PARTY_REF = derivePartyRef(K_TENANT, TELEGRAM_USER_ID_NAMESPACE, USER);

const update = (over: Record<string, unknown> = {}, message: Record<string, unknown> = {}): string => JSON.stringify({
    update_id: 900001,
    message: { message_id: 5, date: 1700000000, text: 'una muzzarella', from: { id: 7000000001, is_bot: false, first_name: 'Ana', username: 'ana_p' }, chat: { id: 7000000001, type: 'private', first_name: 'Ana' }, ...message },
    ...over,
});

function memoryParties(): TelegramPartyStore {
    const reached = new Map<string, string>();
    const hints = new Map<string, PartyLocaleHint>();
    return {
        // What custody does: derives the party's ref under the tenant's key and keeps where it is reached.
        remember: async (userId): Promise<string> => { const ref = derivePartyRef(K_TENANT, TELEGRAM_USER_ID_NAMESPACE, userId); reached.set(ref, userId); return ref; },
        recipientOf: async (partyRef): Promise<string | null> => reached.get(partyRef) ?? null,
        recordLocaleHint: async (partyRef, hint): Promise<void> => { hints.set(partyRef, hint); },
        localeHintOf: async (partyRef): Promise<PartyLocaleHint | null> => hints.get(partyRef) ?? null,
    };
}

function makeAdapter(sendText: TelegramBotClient['sendText'] = async () => ({ outcome: 'accepted', messageId: '31' })): { adapter: TelegramAdapter; ingest: jest.Mock<ChannelDuplexClient['ingest']>; parties: TelegramPartyStore; sendText: jest.Mock<TelegramBotClient['sendText']> } {
    const ingest = jest.fn<ChannelDuplexClient['ingest']>(async () => ({ partyToken: 't' }));
    const duplex = { ingest } as unknown as ChannelDuplexClient;
    const parties = memoryParties();
    const send = jest.fn<TelegramBotClient['sendText']>(sendText);
    const config: TelegramAdapterConfig = {
        channel_name: CHANNEL,
        secretToken: async () => SECRET,
        bot: async () => ({ sendText: send, getMe: jest.fn(), setWebhook: jest.fn(), deleteWebhook: jest.fn() }) as unknown as TelegramBotClient,
        parties,
    };
    return { adapter: new TelegramAdapter(config, duplex), ingest, parties, sendText: send };
}

const directive = (recipient_ref: string, content = 'una muzzarella, $9'): ChannelDirectiveContent => ({ id: 'd1', lease_token: 'lease-1', channel_name: CHANNEL, recipient_ref, content_ref: 'c', delivery_mode: 'freeform' as const, correlation: { session_key: 's', turn_seq: 1 }, content });

describe('the secret token (fail-closed, before the body is read)', () => {
    it.each([[undefined], [''], ['wrong'], [SECRET + 'x'], [SECRET.slice(1)]])('%p ingests nothing and refuses', async (header) => {
        const { adapter, ingest } = makeAdapter();
        expect(await adapter.handleWebhook(update(), header)).toEqual({ accepted: false, refusal: 'secret' });
        expect(ingest).not.toHaveBeenCalled();
    });

    it('is checked before the body: a wrong token with an unreadable body is still a secret refusal', async () => {
        const { adapter } = makeAdapter();
        expect(await adapter.handleWebhook('not json', 'wrong')).toEqual({ accepted: false, refusal: 'secret' });
    });
});

describe('a private person\'s text', () => {
    it('is one governed turn for the party keyed by their user id, attested by the provider', async () => {
        const { adapter, ingest } = makeAdapter();
        expect(await adapter.handleWebhook(update(), SECRET)).toEqual({ accepted: true, taken: true });
        expect(ingest).toHaveBeenCalledTimes(1);
        expect(ingest).toHaveBeenCalledWith({
            partyRef: PARTY_REF,
            channelName: CHANNEL,
            message: 'una muzzarella',
            idempotencyKey: deriveIdempotencyKey(CHANNEL, '900001'),
            attestation: { signature_verified: true, attested_by: 'channel_provider', channel_message_id: 'telegram-update-900001', provider_timestamp: '2023-11-14T22:13:20.000Z' },
        });
    });

    it('crosses nothing of Telegram\'s to the runtime: not the id, not the username, not the name', async () => {
        const { adapter, ingest } = makeAdapter();
        await adapter.handleWebhook(update(), SECRET);
        const seen = JSON.stringify(ingest.mock.calls);
        for (const secret of [USER, 'ana_p', 'Ana']) expect(seen).not.toContain(secret);
    });

    it('a re-fired update derives the same idempotency key, and a different update a different one', async () => {
        const { adapter, ingest } = makeAdapter();
        await adapter.handleWebhook(update(), SECRET);
        await adapter.handleWebhook(update(), SECRET);
        await adapter.handleWebhook(update({ update_id: 900002 }), SECRET);
        const keys = ingest.mock.calls.map(([input]) => input.idempotencyKey);
        expect(keys[0]).toBe(keys[1]);
        expect(keys[2]).not.toBe(keys[0]);
    });

    it('records where the party is reached before the turn is handed over', async () => {
        const { adapter, parties } = makeAdapter();
        await adapter.handleWebhook(update(), SECRET);
        expect(await parties.recipientOf(PARTY_REF)).toBe(USER);
    });

    it('a failure of the runtime fails the webhook, so Telegram sends the update again', async () => {
        const { adapter, ingest } = makeAdapter();
        ingest.mockRejectedValueOnce(new Error('runtime down'));
        await expect(adapter.handleWebhook(update(), SECRET)).rejects.toThrow();
    });
});

describe('what is acknowledged and ignored (a retry would only repeat it)', () => {
    it.each([
        ['a group conversation', update({}, { chat: { id: -100123, type: 'group' } })],
        ['a supergroup', update({}, { chat: { id: -100123, type: 'supergroup' } })],
        ['a channel post', JSON.stringify({ update_id: 1, channel_post: { chat: { id: -1, type: 'channel' }, text: 'x' } })],
        ['an edited message', JSON.stringify({ update_id: 1, edited_message: { text: 'x' } })],
        ['a photo with no text', update({}, { text: undefined, photo: [{}] })],
        ['an empty text', update({}, { text: '' })],
        ['a message from a bot', update({}, { from: { id: 7000000001, is_bot: true } })],
        ['a callback query', JSON.stringify({ update_id: 1, callback_query: { id: 'x', data: 'y' } })],
    ])('%s is acknowledged and makes no turn', async (_name, body) => {
        const { adapter, ingest } = makeAdapter();
        expect(await adapter.handleWebhook(body, SECRET)).toEqual({ accepted: true, taken: false });
        expect(ingest).not.toHaveBeenCalled();
    });
});

describe('what is refused (it is not a Telegram update this adapter can read)', () => {
    it.each([
        ['not JSON', 'nope'],
        ['a JSON array', '[]'],
        ['no update_id', JSON.stringify({ message: {} })],
        ['an update_id that is not an id', JSON.stringify({ update_id: 'x' })],
        ['a private conversation whose id is not the sender\'s', update({}, { chat: { id: 5, type: 'private' } })],
        ['a sender id that is no user id', update({}, { from: { id: -3, is_bot: false }, chat: { id: -3, type: 'private' } })],
    ])('%s', async (_name, body) => {
        const { adapter, ingest } = makeAdapter();
        expect(await adapter.handleWebhook(body, SECRET)).toEqual({ accepted: false, refusal: 'unreadable' });
        expect(ingest).not.toHaveBeenCalled();
    });
});

describe('the ids Telegram numbers, which the runtime refuses bare', () => {
    // A real `update_id` and `message_id` are bare integers of nine digits, which `NonAddressStringSchema` reads as a phone number (QI-001).
    it('cross as ids the runtime accepts, for an update and for a sent message', async () => {
        const { adapter, ingest } = makeAdapter(async () => ({ outcome: 'accepted', messageId: '1234567890' }));
        await adapter.handleWebhook(update({ update_id: 912345678 }), SECRET);
        const attestation = (ingest.mock.calls[0]?.[0] as { attestation: { channel_message_id: string } }).attestation;
        expect(NonAddressStringSchema.safeParse(attestation.channel_message_id).success).toBe(true);
        expect(NonAddressStringSchema.safeParse('912345678').success).toBe(false);
        const sent = await adapter.send(directive(PARTY_REF));
        expect(NonAddressStringSchema.safeParse((sent as { provider_message_id: string }).provider_message_id).success).toBe(true);
    });
});

describe('the reply (leg 2)', () => {
    it('is sent to the id the party was heard from, and an accepted send is attested by Telegram with its message id', async () => {
        const { adapter, sendText } = makeAdapter();
        await adapter.handleWebhook(update(), SECRET);
        expect(await adapter.send(directive(PARTY_REF))).toEqual({ outcome: 'accepted', provider_message_id: 'telegram-message-31', attested_by: 'channel_provider' });
        expect(sendText).toHaveBeenCalledWith(USER, 'una muzzarella, $9');
    });

    it('a party the edge never heard from is a refusal by the runtime, `no_prior_contact`, and nothing is sent', async () => {
        const { adapter, sendText } = makeAdapter();
        expect(await adapter.send(directive(PARTY_REF))).toEqual({ outcome: 'refused', attested_by: 'runtime', reason: 'no_prior_contact' });
        expect(sendText).not.toHaveBeenCalled();
    });

    it.each<[TelegramSendResult, unknown]>([
        [{ outcome: 'refused' }, { outcome: 'refused', attested_by: 'channel_provider', reason: 'provider_refused' }],
        [{ outcome: 'unknown' }, { outcome: 'unknown' }],
    ])('Telegram\'s %j settles as %j, and is sent once', async (answer, settled) => {
        const { adapter, sendText } = makeAdapter(async () => answer);
        await adapter.handleWebhook(update(), SECRET);
        expect(await adapter.send(directive(PARTY_REF))).toEqual(settled);
        expect(sendText).toHaveBeenCalledTimes(1);
    });
});

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The Telegram adapter: the secret token is checked before anything is read, only a private person's text is a turn, a
 * party is keyed by the user id and nothing of Telegram's crosses to the runtime but the keyed `party_ref`, and a reply
 * goes where the party was last heard from and is never sent twice.
 */
import { describe, it, expect, jest } from '@jest/globals';
import { TELEGRAM_USER_ID_NAMESPACE, NonAddressStringSchema, derivePartyRef, deriveIdempotencyKey } from '@zarel-ai/channel-port';
import { ZarelAPIError, type ChannelDirectiveContent } from '@zarel-ai/sdk';
import type { ChannelDuplexClient, PartyLocaleHint } from '../../src/duplex-client';
import { TelegramAdapter, type TelegramAdapterConfig, type TelegramPartyStore } from '../../src/infrastructure/telegram/telegram-adapter';
import type { TelegramBotClient, TelegramSendResult } from '../../src/infrastructure/telegram/telegram-bot-client';
import { TELEGRAM_BOT_DESCRIPTOR } from '../../src/infrastructure/telegram/telegram-descriptor';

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

type Bot = Pick<TelegramBotClient, 'sendText' | 'editText' | 'answerCallbackQuery'>;
interface Made {
    adapter: TelegramAdapter;
    ingest: jest.Mock<ChannelDuplexClient['ingest']>;
    link: jest.Mock<ChannelDuplexClient['link']>;
    decide: jest.Mock<ChannelDuplexClient['decide']>;
    parties: TelegramPartyStore;
    sendText: jest.Mock<TelegramBotClient['sendText']>;
    editText: jest.Mock<TelegramBotClient['editText']>;
    answerCallbackQuery: jest.Mock<TelegramBotClient['answerCallbackQuery']>;
}

function makeAdapter(sendText: TelegramBotClient['sendText'] = async () => ({ outcome: 'accepted', messageId: '31' })): Made {
    const ingest = jest.fn<ChannelDuplexClient['ingest']>(async () => ({ partyToken: 't' }));
    const link = jest.fn<ChannelDuplexClient['link']>(async () => ({ outcome: 'taken', text: 'Linked.' }));
    const decide = jest.fn<ChannelDuplexClient['decide']>(async () => ({ outcome: 'taken', text: 'You approved it.' }));
    const duplex = { ingest, link, decide } as unknown as ChannelDuplexClient;
    const parties = memoryParties();
    const send = jest.fn<TelegramBotClient['sendText']>(sendText);
    const editText = jest.fn<TelegramBotClient['editText']>(async (_u, messageId) => ({ outcome: 'accepted', messageId }));
    const answerCallbackQuery = jest.fn<TelegramBotClient['answerCallbackQuery']>(async () => ({ outcome: 'ok', value: undefined }));
    const bot: Bot = { sendText: send, editText, answerCallbackQuery };
    const config: TelegramAdapterConfig = {
        channel_name: CHANNEL,
        secretToken: async () => SECRET,
        bot: async () => ({ ...bot, getMe: jest.fn(), setWebhook: jest.fn(), deleteWebhook: jest.fn() }) as unknown as TelegramBotClient,
        parties,
    };
    return { adapter: new TelegramAdapter(config, duplex), ingest, link, decide, parties, sendText: send, editText, answerCallbackQuery };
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

describe('`/start <code>` links the party, and is no turn', () => {
    const CODE = 'Ab3_-'.repeat(8) + 'xyz';

    it.each([
        ['the deep link\'s command', `/start ${CODE}`],
        ['the command addressed to the bot', `/start@pizzeria_bot ${CODE}`],
    ])('posts %s as the party\'s link action under the update\'s key, and says back what the runtime answered', async (_label, text) => {
        const { adapter, ingest, link, sendText } = makeAdapter();
        expect(await adapter.handleWebhook(update({}, { text }), SECRET)).toEqual({ accepted: true, taken: true });
        expect(link).toHaveBeenCalledWith({ partyRef: PARTY_REF, code: CODE, idempotencyKey: deriveIdempotencyKey(CHANNEL, '900001') });
        expect(ingest).not.toHaveBeenCalled();
        expect(sendText).toHaveBeenCalledWith(USER, 'Linked.');
    });

    it('asks for the answer in the language Telegram says the person reads, and keeps the hint', async () => {
        const { adapter, link, parties } = makeAdapter();
        await adapter.handleWebhook(update({}, { text: `/start ${CODE}`, from: { id: 7000000001, is_bot: false, language_code: 'es' } }), SECRET);
        expect(link).toHaveBeenCalledWith(expect.objectContaining({ localeHint: { kind: 'language', value: 'es' } }));
        expect(await parties.localeHintOf(PARTY_REF)).toEqual({ kind: 'language', value: 'es' });
    });

    it.each([
        ['a bare /start', '/start'],
        ['a payload that is no code', '/start hola'],
        ['a code inside a sentence', `mi código es ${CODE}`],
    ])('takes %s as a turn', async (_label, text) => {
        const { adapter, ingest, link } = makeAdapter();
        await adapter.handleWebhook(update({}, { text }), SECRET);
        expect(link).not.toHaveBeenCalled();
        expect(ingest).toHaveBeenCalledTimes(1);
    });

    it('says back a refusal the runtime answered, and takes the update, so it is not redelivered', async () => {
        const { adapter, link, sendText } = makeAdapter();
        link.mockResolvedValueOnce({ outcome: 'refused', text: 'Este código no vincula nada.' });
        expect(await adapter.handleWebhook(update({}, { text: `/start ${CODE}` }), SECRET)).toEqual({ accepted: true, taken: true });
        expect(sendText).toHaveBeenCalledWith(USER, 'Este código no vincula nada.');
    });

    it('lets any other failure through, so the update is redelivered, and says nothing', async () => {
        const { adapter, link, sendText } = makeAdapter();
        link.mockRejectedValueOnce(new ZarelAPIError(503, 'unavailable', 'unavailable', 'unavailable'));
        await expect(adapter.handleWebhook(update({}, { text: `/start ${CODE}` }), SECRET)).rejects.toBeInstanceOf(ZarelAPIError);
        expect(sendText).not.toHaveBeenCalled();
    });
});

describe('an approver\'s notice (leg 2)', () => {
    const TOKENS = { approved: 'A'.repeat(22), rejected: 'B'.repeat(22) };
    const notice = (over: Partial<ChannelDirectiveContent> = {}): ChannelDirectiveContent => ({
        ...directive(PARTY_REF, 'Approval requested'),
        correlation: { approval_notice: { approval_request_id: '6f1c2a9e-3b4d-4c8e-9a7f-0e1d2c3b4a59', phase: 'raised' } },
        actions: [{ verdict: 'approved', label: 'Approve', data: TOKENS.approved }, { verdict: 'rejected', label: 'Reject', data: TOKENS.rejected }],
        ...over,
    } as ChannelDirectiveContent);

    it('offers its two actions as buttons that carry their tokens back', async () => {
        const { adapter, sendText } = makeAdapter();
        await adapter.handleWebhook(update(), SECRET);
        expect(await adapter.send(notice())).toEqual({ outcome: 'accepted', provider_message_id: 'telegram-message-31', attested_by: 'channel_provider' });
        expect(sendText).toHaveBeenCalledWith(USER, 'Approval requested', [{ text: 'Approve', data: TOKENS.approved }, { text: 'Reject', data: TOKENS.rejected }]);
    });

    it('a close edits the message the notice sent, by the id the runtime kept, and sends nothing new', async () => {
        const { adapter, sendText, editText } = makeAdapter();
        await adapter.handleWebhook(update(), SECRET);
        const closed = notice({ content: 'Approved', actions: undefined, replaces: 'telegram-message-31', correlation: { approval_notice: { approval_request_id: '6f1c2a9e-3b4d-4c8e-9a7f-0e1d2c3b4a59', phase: 'closed' } } } as Partial<ChannelDirectiveContent>);
        expect(await adapter.send(closed)).toEqual({ outcome: 'accepted', provider_message_id: 'telegram-message-31', attested_by: 'channel_provider' });
        expect(editText).toHaveBeenCalledWith(USER, '31', 'Approved');
        expect(sendText).not.toHaveBeenCalled();
    });

    it.each([
        ['a close naming a message that is no Telegram message of this adapter\'s', notice({ actions: undefined, replaces: 'wamid.HBgL' } as Partial<ChannelDirectiveContent>)],
        ['a button whose data Telegram would not carry back (over 64 bytes)', notice({ actions: [{ verdict: 'approved', label: 'Approve', data: 'A'.repeat(65) }] } as unknown as Partial<ChannelDirectiveContent>)],
    ])('%s is refused by the runtime, and nothing is sent', async (_case, content) => {
        const { adapter, sendText, editText } = makeAdapter();
        await adapter.handleWebhook(update(), SECRET);
        expect(await adapter.send(content)).toEqual({ outcome: 'refused', attested_by: 'runtime' });
        expect(sendText).not.toHaveBeenCalled();
        expect(editText).not.toHaveBeenCalled();
    });
});

describe('a press of a notice\'s button (`callback_query`)', () => {
    const TOKEN = 'A'.repeat(22);
    const NOTICE_TEXT = 'Approval requested\nUpdate Withdrawals #7';
    const press = (over: Record<string, unknown> = {}, message: Record<string, unknown> = {}): string => JSON.stringify({
        update_id: 900010,
        callback_query: {
            id: '4382bfdwdsb323b2d9', chat_instance: '-8', data: TOKEN,
            from: { id: 7000000001, is_bot: false, first_name: 'Ana', language_code: 'es' },
            message: { message_id: 31, date: 1700000000, text: NOTICE_TEXT, chat: { id: 7000000001, type: 'private' }, ...message },
            ...over,
        },
    });

    it('decides as the party that pressed, under a key of the press, and says the answer back on the press and on the message', async () => {
        const { adapter, decide, answerCallbackQuery, editText, ingest } = makeAdapter();
        expect(await adapter.handleWebhook(press(), SECRET)).toEqual({ accepted: true, taken: true });
        expect(decide).toHaveBeenCalledWith({
            partyRef: PARTY_REF, action: TOKEN, idempotencyKey: deriveIdempotencyKey(CHANNEL, 'callback-4382bfdwdsb323b2d9'), localeHint: { kind: 'language', value: 'es' },
        });
        expect(answerCallbackQuery).toHaveBeenCalledWith('4382bfdwdsb323b2d9', 'You approved it.');
        expect(editText).toHaveBeenCalledWith(USER, '31', `${NOTICE_TEXT}\n\nYou approved it.`);
        expect(ingest).not.toHaveBeenCalled();
    });

    it('an answer that would make the message longer than Telegram carries cuts the notice, never the answer', async () => {
        const { adapter, editText } = makeAdapter();
        await adapter.handleWebhook(press({}, { text: 'n'.repeat(4096) }), SECRET);
        const edited = editText.mock.calls[0]![2];
        expect(edited.length).toBe(TELEGRAM_BOT_DESCRIPTOR.max_text_length);
        expect(edited.endsWith('…\n\nYou approved it.')).toBe(true);
    });

    it('crosses nothing of Telegram\'s to the runtime but the party and the token', async () => {
        const { adapter, decide } = makeAdapter();
        await adapter.handleWebhook(press(), SECRET);
        const seen = JSON.stringify(decide.mock.calls);
        for (const secret of [USER, 'Ana', '4382bfdwdsb323b2d9', NOTICE_TEXT]) expect(seen).not.toContain(secret);
    });

    it('says back a refusal the runtime answered the same way', async () => {
        const { adapter, decide, answerCallbackQuery, editText } = makeAdapter();
        decide.mockResolvedValueOnce({ outcome: 'refused', text: 'Ya fue decidida.' });
        expect(await adapter.handleWebhook(press(), SECRET)).toEqual({ accepted: true, taken: true });
        expect(answerCallbackQuery).toHaveBeenCalledWith('4382bfdwdsb323b2d9', 'Ya fue decidida.');
        expect(editText).toHaveBeenCalledWith(USER, '31', `${NOTICE_TEXT}\n\nYa fue decidida.`);
    });

    it('lets a failure of the runtime through, so Telegram delivers the press again, and still answers the press with nothing to say', async () => {
        const { adapter, decide, answerCallbackQuery, editText } = makeAdapter();
        const down = new Error('runtime down');
        decide.mockRejectedValueOnce(down);
        await expect(adapter.handleWebhook(press(), SECRET)).rejects.toBe(down);
        // The button stops waiting; the message keeps its buttons, since nothing was decided.
        expect(answerCallbackQuery).toHaveBeenCalledWith('4382bfdwdsb323b2d9');
        expect(editText).not.toHaveBeenCalled();
    });

    it('is refused before anything is read without the secret token', async () => {
        const { adapter, decide, answerCallbackQuery } = makeAdapter();
        expect(await adapter.handleWebhook(press(), 'wrong')).toEqual({ accepted: false, refusal: 'secret' });
        expect(decide).not.toHaveBeenCalled();
        expect(answerCallbackQuery).not.toHaveBeenCalled();
    });

    it.each([
        ['a press in a group conversation', press({}, { chat: { id: -100123, type: 'group' } })],
        ['a press in a conversation that is not the presser\'s', press({}, { chat: { id: 5, type: 'private' } })],
        ['a press whose data is no action token', press({ data: 'approve:42' })],
        ['a press with no data', press({ data: undefined })],
        ['a press of a message Telegram no longer sends', press({ message: undefined })],
        ['a press by a bot', press({ from: { id: 7000000001, is_bot: true } })],
    ])('%s is answered, so the button stops waiting, and decides nothing', async (_case, body) => {
        const { adapter, decide, answerCallbackQuery, editText } = makeAdapter();
        expect(await adapter.handleWebhook(body, SECRET)).toEqual({ accepted: true, taken: false });
        expect(answerCallbackQuery).toHaveBeenCalledWith('4382bfdwdsb323b2d9');
        expect(decide).not.toHaveBeenCalled();
        expect(editText).not.toHaveBeenCalled();
    });

    it('a press with no id cannot be answered, and is acknowledged', async () => {
        const { adapter, decide, answerCallbackQuery } = makeAdapter();
        expect(await adapter.handleWebhook(press({ id: undefined }), SECRET)).toEqual({ accepted: true, taken: false });
        expect(answerCallbackQuery).not.toHaveBeenCalled();
        expect(decide).not.toHaveBeenCalled();
    });
});

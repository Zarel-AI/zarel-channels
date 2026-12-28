// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The Telegram Bot API adapter (`docs/policies/channels.md`): an edge component that drives BOTH legs through the
 * `ChannelDuplexClient` (the single governed ingress), as the WhatsApp adapter does.
 *
 * It asks its party store for the one map a keyed `party_ref` cannot give back — the id a reply is sent to — and for the
 * ref itself, keyed by the tenant's key, which custody holds: the edge holds no key, so the
 * runtime never sees a Telegram id, only the `party_ref` (the id is never logged). A party is the numeric user id of
 * `from.id` (`telegram-user-id`), and ONLY a private conversation is one: in a private conversation the conversation's id
 * is the user's, which is where a reply goes; a group would make one party of many people.
 *
 * Authenticity is the webhook's secret token, registered with `setWebhook` and sent by Telegram in
 * `X-Telegram-Bot-Api-Secret-Token` on every update. It is compared in constant time and BEFORE the body is read or any
 * runtime call is made: a delivery without it ingests nothing and answers nothing about the body.
 *
 * Telegram retries an update until it is answered 2xx, so an update the adapter understands but does not act on (a
 * group, a photo, an edited message) is ACKNOWLEDGED — a retry would only repeat it — and a body it cannot read is
 * REFUSED, so a delivery that is not Telegram's is never taken for one.
 *
 * Two structured actions never become a turn (channels §6, §7): `/start <code>`, a link code, and a press of an
 * approver's notice's button, a `callback_query` whose data is the action token the button carried. Each is posted as
 * the party's action, and what the runtime answers — the sentence, in the person's language — is said back: a link's
 * as a message, a press's on the press (`answerCallbackQuery`) and on the pressed message, whose buttons go away. A
 * press the adapter will not post (in a group, of data that is no token) is still answered, so its button stops
 * waiting, and decides nothing. The adapter authors none of what it says back.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { ApprovalActionTokenSchema, canonicalizeTelegramUserId, deriveIdempotencyKey, fitText, parseChannelLinkCode } from '@zarel-ai/channel-port';
import type { ChannelDirectiveContent } from '@zarel-ai/sdk';
import type { ChannelDuplexClient, DirectiveSender, DirectiveSendOutcome, PartyActionAnswer, PartyLocaleHint } from '../../duplex-client.js';
import type { TelegramBotClient, TelegramButton, TelegramSendResult } from './telegram-bot-client.js';
import { TELEGRAM_BOT_DESCRIPTOR } from './telegram-descriptor.js';

/** The header Telegram sends the secret token in (lower case: how an edge reads headers). */
export const TELEGRAM_SECRET_HEADER = 'x-telegram-bot-api-secret-token';

/**
 * Telegram's own bound on a secret token: 1–256 characters of `A-Z a-z 0-9 _ -`. One this adapter generates is checked
 * against it when it is registered, and one it receives is compared as it came.
 */
export const TELEGRAM_SECRET_TOKEN_SHAPE = /^[A-Za-z0-9_-]{1,256}$/;

/** Constant-time equality of two secrets of any length: both are digested first, so the comparison reads a fixed size. */
function secretsMatch(provided: string | undefined, expected: string): boolean {
    if (provided === undefined) return false;
    const a = createHash('sha256').update(provided, 'utf8').digest();
    const b = createHash('sha256').update(expected, 'utf8').digest();
    return timingSafeEqual(a, b);
}

/** The edge's map from a party to the Telegram user id it is reached at. */
export interface TelegramPartyStore {
    /**
     * Record `userId` as where its party is reached, and answer the party's `party_ref`. The store derives the ref: the key it is
     * keyed by is the tenant's, which never leaves custody, so the edge holds no key. Idempotent: a party is reached at one id, for good.
     */
    remember(userId: string): Promise<string>;
    /** The user id `partyRef` is reached at, or null when the edge never recorded one. */
    recipientOf(partyRef: string): Promise<string | null>;
    /** What Telegram last said of the person's language, kept with the party for the runtime to map to a locale. */
    recordLocaleHint(partyRef: string, hint: PartyLocaleHint): Promise<void>;
    /** What the party's transport last said of its language, or null when it said none. */
    localeHintOf(partyRef: string): Promise<PartyLocaleHint | null>;
}

export interface TelegramAdapterConfig {
    /** The declared channel id this adapter serves: part of the idempotency key, so a re-fired update dedupes. */
    readonly channel_name: string;
    /**
     * The secret token registered with `setWebhook` for this channel, asked when an update arrives: the adapter holds no secret,
     * the edge it runs in keeps none, and custody answers it.
     */
    readonly secretToken: () => Promise<string>;
    /** The bot, built when a send needs it, from the token custody holds. */
    readonly bot: () => Promise<TelegramBotClient>;
    readonly parties: TelegramPartyStore;
}

export type TelegramWebhookAnswer =
    | { readonly accepted: true; readonly taken: boolean }
    | { readonly accepted: false; readonly refusal: 'secret' | 'unreadable' };

interface TelegramTurn {
    readonly updateId: string;
    readonly userId: string;
    readonly text: string;
    readonly providerTimestamp?: string;
    /** The person's `language_code` (an IETF tag) when Telegram sends one: the transport's hint of their language. */
    readonly languageCode?: string;
}

/** A BCP-47 language tag as Telegram reports it (`es`, `pt-br`); anything else is no hint. */
const LANGUAGE_TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/;

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A positive integer a JSON number carries exactly. */
const isId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** A press of a button of a message the bot sent to a person's private conversation. */
interface TelegramPress {
    /** Telegram's id of the press, which it is answered by: the idempotency key's source, never sent to the runtime. */
    readonly callbackQueryId: string;
    readonly userId: string;
    /** The pressed message, in the person's conversation, and its text as Telegram sent it back. */
    readonly messageId: string;
    readonly messageText?: string;
    /** The action token the button carried. */
    readonly action: string;
    readonly languageCode?: string;
}

/**
 * What an update is to the adapter: `unreadable` when it is not a Telegram update at all, `ignored` when it is one that
 * is neither a private person's typed text nor a press, `turn` for the text, `press` for a press of a notice's button,
 * and `pressIgnored` for a press it answers and posts nothing of.
 */
type Parsed =
    | { readonly kind: 'unreadable' }
    | { readonly kind: 'ignored' }
    | { readonly kind: 'turn'; readonly turn: TelegramTurn }
    | { readonly kind: 'press'; readonly press: TelegramPress }
    | { readonly kind: 'pressIgnored'; readonly callbackQueryId: string };

/** A person's `language_code` as Telegram sends it, when it is a language tag. */
function languageOf(from: Readonly<Record<string, unknown>>): string | undefined {
    const code = from['language_code'];
    return typeof code === 'string' && LANGUAGE_TAG.test(code) && code.length <= 16 ? code : undefined;
}

/**
 * A `callback_query`: a press, when it is a person's, in the private conversation the pressed message was sent to, and
 * carries an action token; any other is answered and posts nothing. One with no id cannot even be answered.
 */
function parseCallback(query: Readonly<Record<string, unknown>>): Parsed {
    const id = query['id'];
    if (typeof id !== 'string' || id.length === 0) return { kind: 'ignored' };
    const ignored: Parsed = { kind: 'pressIgnored', callbackQueryId: id };
    const from = query['from'];
    const message = query['message'];
    if (!isObject(from) || from['is_bot'] === true || !isId(from['id']) || !isObject(message)) return ignored;
    const conversation = message['chat'];
    if (!isObject(conversation) || conversation['type'] !== 'private' || conversation['id'] !== from['id'] || !isId(message['message_id'])) return ignored;
    const data = query['data'];
    if (typeof data !== 'string' || !ApprovalActionTokenSchema.safeParse(data).success) return ignored;
    const userId = canonicalizeTelegramUserId(String(from['id']));
    if (userId === null) return ignored;
    const text = message['text'];
    const languageCode = languageOf(from);
    return {
        kind: 'press',
        press: {
            callbackQueryId: id, userId, messageId: String(message['message_id']), action: data,
            ...(typeof text === 'string' && text.length > 0 ? { messageText: text } : {}),
            ...(languageCode !== undefined ? { languageCode } : {}),
        },
    };
}

/**
 * `/start <code>` — what Telegram sends when a person opens the bot's deep link (`t.me/<bot>?start=<code>`) or types the
 * command: the payload is a link code (channels §7) when it has a link code's shape, and anything else is a turn.
 */
const START_COMMAND = /^\/start(?:@[A-Za-z0-9_]+)?\s+(\S+)\s*$/;

/** The link code a private text carries as `/start <code>`, or null. */
function linkCodeOf(text: string): string | null {
    const payload = START_COMMAND.exec(text)?.[1];
    return payload === undefined ? null : parseChannelLinkCode(payload);
}

function parseUpdate(rawBody: string): Parsed {
    let doc: unknown;
    try {
        doc = JSON.parse(rawBody);
    } catch {
        return { kind: 'unreadable' };
    }
    if (!isObject(doc) || !isId(doc['update_id'])) return { kind: 'unreadable' };
    const query = doc['callback_query'];
    if (isObject(query)) return parseCallback(query);
    const message = doc['message'];
    if (!isObject(message)) return { kind: 'ignored' };
    const conversation = message['chat'];
    const from = message['from'];
    if (!isObject(conversation) || conversation['type'] !== 'private' || !isObject(from) || from['is_bot'] === true) return { kind: 'ignored' };
    const text = message['text'];
    if (typeof text !== 'string' || text.length === 0) return { kind: 'ignored' };
    // A private conversation's id IS the user's: an update where they differ is not one the adapter understands.
    if (!isId(from['id']) || conversation['id'] !== from['id']) return { kind: 'unreadable' };
    const userId = canonicalizeTelegramUserId(String(from['id']));
    if (userId === null) return { kind: 'unreadable' };
    const date = message['date'];
    const providerTimestamp = isId(date) ? new Date(date * 1000).toISOString() : undefined;
    const languageCode = languageOf(from);
    return { kind: 'turn', turn: { updateId: String(doc['update_id']), userId, text, ...(providerTimestamp ? { providerTimestamp } : {}), ...(languageCode !== undefined ? { languageCode } : {}) } };
}

/**
 * Telegram's ids are bare integers, and the runtime refuses any provider id that is only digits as address-shaped (QI-001,
 * `NonAddressStringSchema`): a real `update_id` is nine digits. A namespaced id is opaque to it and still names what it is.
 */
function providerId(kind: 'update' | 'message', id: string): string {
    return `telegram-${kind}-${id}`;
}

/** The Telegram message id inside a provider message id this adapter reported, or null when it is not one. */
function messageIdOf(providerMessageId: string): string | null {
    return /^telegram-message-([1-9][0-9]{0,15})$/.exec(providerMessageId)?.[1] ?? null;
}

/** The bytes Telegram carries back as a button's `callback_data`. */
const MAX_BUTTON_DATA_BYTES = TELEGRAM_BOT_DESCRIPTOR.actions?.max_data_bytes ?? 0;

/** The pressed message, said again with what the press came to: the notice's own text first, when Telegram sent it back. */
/**
 * The pressed message: the notice, a blank line and the press's answer, in what one message carries. The notice was
 * rendered with room for any answer, so this cut is a backstop: it shortens the notice, never the answer, which is
 * what the person is told happened.
 */
const pressedText = (press: TelegramPress, answer: string): string =>
    (press.messageText === undefined ? answer : fitText(press.messageText, `\n\n${answer}`, TELEGRAM_TEXT_MAX));
// The descriptor carries actions, so its schema holds it to declaring the length.
const TELEGRAM_TEXT_MAX = textMaxOf(TELEGRAM_BOT_DESCRIPTOR.max_text_length);
function textMaxOf(declared: number | undefined): number {
    if (declared === undefined) throw new Error('the Telegram descriptor declares no max_text_length');
    return declared;
}

export class TelegramAdapter implements DirectiveSender {
    constructor(
        private readonly config: TelegramAdapterConfig,
        private readonly duplex: ChannelDuplexClient,
    ) {}

    /**
     * Leg 1 — an inbound update: verify the secret token (fail-closed, before the body is read) → parse → ingest one
     * governed turn for a private person's text. A retried update derives the same idempotency key and is deduped runtime-side.
     */
    async handleWebhook(rawBody: string, secretHeader: string | undefined): Promise<TelegramWebhookAnswer> {
        if (!secretsMatch(secretHeader, await this.config.secretToken())) return { accepted: false, refusal: 'secret' };
        const parsed = parseUpdate(rawBody);
        if (parsed.kind === 'unreadable') return { accepted: false, refusal: 'unreadable' };
        if (parsed.kind === 'ignored') return { accepted: true, taken: false };
        if (parsed.kind === 'pressIgnored') {
            // Answered with nothing to say, so the button stops waiting; nothing is posted.
            await (await this.config.bot()).answerCallbackQuery(parsed.callbackQueryId);
            return { accepted: true, taken: false };
        }
        if (parsed.kind === 'press') {
            await this.press(parsed.press);
            return { accepted: true, taken: true };
        }
        const code = linkCodeOf(parsed.turn.text);
        if (code !== null) await this.link(parsed.turn, code);
        else await this.ingest(parsed.turn);
        return { accepted: true, taken: true };
    }

    private async ingest(turn: TelegramTurn): Promise<void> {
        // The reply address is recorded BEFORE the turn: a turn the runtime accepts can always be answered.
        const { partyRef } = await this.partyOf(turn.userId, turn.languageCode);
        await this.duplex.ingest({
            partyRef,
            channelName: this.config.channel_name,
            message: turn.text,
            idempotencyKey: deriveIdempotencyKey(this.config.channel_name, turn.updateId),
            // The crossing is attested by Telegram: the secret token it registered just verified.
            attestation: {
                signature_verified: true,
                attested_by: 'channel_provider',
                channel_message_id: providerId('update', turn.updateId),
                ...(turn.providerTimestamp ? { provider_timestamp: turn.providerTimestamp } : {}),
            },
        });
    }

    /** Where the party is reached, recorded with what Telegram says of its language: the ref the runtime knows it by. */
    private async partyOf(userId: string, languageCode: string | undefined): Promise<{ readonly partyRef: string; readonly localeHint?: PartyLocaleHint }> {
        const partyRef = await this.config.parties.remember(userId);
        if (languageCode === undefined) return { partyRef };
        const localeHint: PartyLocaleHint = { kind: 'language', value: languageCode };
        await this.config.parties.recordLocaleHint(partyRef, localeHint);
        return { partyRef, localeHint };
    }

    /**
     * A link code the party sent: its address is recorded as a turn's is, and the code is posted as the party's action,
     * never as a turn. What the runtime answered — linked, or its final refusal (a code that links nothing, a party linked
     * already) — is said back as a message, and the update is taken. What the send of that message came to changes
     * nothing: the link stands either way.
     */
    private async link(turn: TelegramTurn, code: string): Promise<void> {
        const party = await this.partyOf(turn.userId, turn.languageCode);
        const answer = await this.duplex.link({ ...party, code, idempotencyKey: deriveIdempotencyKey(this.config.channel_name, turn.updateId) });
        await (await this.config.bot()).sendText(turn.userId, answer.text);
    }

    /**
     * A press of a notice's button: the token it carried is posted as the party's decision, under a key of Telegram's id
     * of the press, so a press delivered again decides once. What the runtime answered (a decision, or its final refusal)
     * is said on the press and on the pressed message, whose buttons go away.
     *
     * A failure that is no answer (a key whose write is still running, a runtime that is down or faulted, no answer at
     * all) is one a retry can help: the press is still answered, with nothing to say, so the button stops waiting, and the
     * failure is thrown, so Telegram delivers the press again; its retry, under the same key, is answered with what the
     * first came to, or decides once the runtime answers. Every refusal the decision can come to is a final answer, so
     * nothing a retry cannot change is delivered again.
     */
    private async press(press: TelegramPress): Promise<void> {
        let answer: PartyActionAnswer;
        try {
            const party = await this.partyOf(press.userId, press.languageCode);
            answer = await this.duplex.decide({ ...party, action: press.action, idempotencyKey: deriveIdempotencyKey(this.config.channel_name, `callback-${press.callbackQueryId}`) });
        } catch (err) {
            await (await this.config.bot()).answerCallbackQuery(press.callbackQueryId);
            throw err;
        }
        const bot = await this.config.bot();
        await bot.answerCallbackQuery(press.callbackQueryId, answer.text);
        await bot.editText(press.userId, press.messageId, pressedText(press, answer.text));
    }

    async localeHintOf(recipientRef: string): Promise<PartyLocaleHint | null> {
        return await this.config.parties.localeHintOf(recipientRef);
    }

    /**
     * Leg 2 — the DirectiveSender the duplex client drives: the id the party is reached at (edge store), then
     * `sendMessage`. The Bot API takes no idempotency key and sends no later status, so an accepted send is attested by
     * Telegram's own answer and an `unknown` one is settled as such, never sent again. A party the edge holds no id for
     * is a refusal, `no_prior_contact` (a bot cannot write first): nothing left.
     *
     * An approver's notice carries its actions, sent as buttons whose data is each action's token; its close `replaces`
     * the message the notice sent, which is edited in place (`editMessageText`) and loses its buttons. A button whose data
     * Telegram would not carry back, or a message to edit that no send of this adapter's reported, is refused before
     * anything is sent.
     */
    async send(directive: ChannelDirectiveContent): Promise<DirectiveSendOutcome> {
        const userId = await this.config.parties.recipientOf(directive.recipient_ref);
        if (userId === null) return { outcome: 'refused', attested_by: 'runtime', reason: 'no_prior_contact' };
        const { content } = directive;
        let sent: TelegramSendResult;
        if (directive.replaces !== undefined) {
            const messageId = messageIdOf(directive.replaces);
            if (messageId === null) return { outcome: 'refused', attested_by: 'runtime' };
            sent = await (await this.config.bot()).editText(userId, messageId, content);
        } else {
            const buttons: TelegramButton[] = (directive.actions ?? []).map((action) => ({ text: action.label, data: action.data }));
            if (buttons.some((button) => Buffer.byteLength(button.data, 'utf8') > MAX_BUTTON_DATA_BYTES)) return { outcome: 'refused', attested_by: 'runtime' };
            sent = await (await this.config.bot()).sendText(userId, content, ...(buttons.length === 0 ? [] : [buttons]));
        }
        switch (sent.outcome) {
        case 'accepted': return { outcome: 'accepted', provider_message_id: providerId('message', sent.messageId), attested_by: 'channel_provider' };
        case 'refused': return { outcome: 'refused', attested_by: 'channel_provider', reason: 'provider_refused' };
        case 'unknown': return { outcome: 'unknown' };
        }
    }
}

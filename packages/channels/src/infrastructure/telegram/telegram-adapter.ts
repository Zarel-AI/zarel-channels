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
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { canonicalizeTelegramUserId, deriveIdempotencyKey } from '@zarel-ai/channel-port';
import type { ChannelDirectiveContent } from '@zarel-ai/sdk';
import type { ChannelDuplexClient, DirectiveSender, DirectiveSendOutcome, PartyLocaleHint } from '../../duplex-client.js';
import type { TelegramBotClient } from './telegram-bot-client.js';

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

/**
 * What an update is to the adapter: `unreadable` when it is not a Telegram update at all, `ignored` when it is one that
 * is not a private person's typed text, and `turn` otherwise.
 */
type Parsed = { readonly kind: 'unreadable' } | { readonly kind: 'ignored' } | { readonly kind: 'turn'; readonly turn: TelegramTurn };

function parseUpdate(rawBody: string): Parsed {
    let doc: unknown;
    try {
        doc = JSON.parse(rawBody);
    } catch {
        return { kind: 'unreadable' };
    }
    if (!isObject(doc) || !isId(doc['update_id'])) return { kind: 'unreadable' };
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
    const code = from['language_code'];
    const languageCode = typeof code === 'string' && LANGUAGE_TAG.test(code) && code.length <= 16 ? code : undefined;
    return { kind: 'turn', turn: { updateId: String(doc['update_id']), userId, text, ...(providerTimestamp ? { providerTimestamp } : {}), ...(languageCode !== undefined ? { languageCode } : {}) } };
}

/**
 * Telegram's ids are bare integers, and the runtime refuses any provider id that is only digits as address-shaped (QI-001,
 * `NonAddressStringSchema`): a real `update_id` is nine digits. A namespaced id is opaque to it and still names what it is.
 */
function providerId(kind: 'update' | 'message', id: string): string {
    return `telegram-${kind}-${id}`;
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
        await this.ingest(parsed.turn);
        return { accepted: true, taken: true };
    }

    private async ingest(turn: TelegramTurn): Promise<void> {
        // The reply address is recorded BEFORE the turn: a turn the runtime accepts can always be answered.
        const partyRef = await this.config.parties.remember(turn.userId);
        if (turn.languageCode !== undefined) await this.config.parties.recordLocaleHint(partyRef, { kind: 'language', value: turn.languageCode });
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

    async localeHintOf(recipientRef: string): Promise<PartyLocaleHint | null> {
        return await this.config.parties.localeHintOf(recipientRef);
    }

    /**
     * Leg 2 — the DirectiveSender the duplex client drives: the id the party is reached at (edge store), then
     * `sendMessage`. The Bot API takes no idempotency key and sends no later status, so an accepted send is attested by
     * Telegram's own answer and an `unknown` one is settled as such, never sent again. A party the edge holds no id for
     * is a refusal, `no_prior_contact` (a bot cannot write first): nothing left.
     */
    async send(directive: ChannelDirectiveContent): Promise<DirectiveSendOutcome> {
        const userId = await this.config.parties.recipientOf(directive.recipient_ref);
        if (userId === null) return { outcome: 'refused', attested_by: 'runtime', reason: 'no_prior_contact' };
        const sent = await (await this.config.bot()).sendText(userId, directive.content);
        switch (sent.outcome) {
        case 'accepted': return { outcome: 'accepted', provider_message_id: providerId('message', sent.messageId), attested_by: 'channel_provider' };
        case 'refused': return { outcome: 'refused', attested_by: 'channel_provider', reason: 'provider_refused' };
        case 'unknown': return { outcome: 'unknown' };
        }
    }
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The Telegram Bot API as a PORT the adapter and the edge test against, and its implementation over the edge's
 * egress proxy (`@zarel-ai/egress-http`).
 *
 * An implementation is built per channel from the bot token the tenant loaded on that channel — its own bot, made
 * with @BotFather, never one of Zarel's. The token is the one secret of the call and it travels in the URL path, so:
 * it is checked against the Bot API's own shape before it is put in a URL, and no value this module returns or throws
 * holds it (a transport error's text may name the URL, so an error is never read, only classified).
 *
 * THE OUTCOMES (`DirectiveSendOutcome`'s rule): `accepted` with Telegram's message id; `refused` when Telegram answered
 * a 4xx — it will not deliver this (the bot was blocked, the conversation is gone, the token is revoked); `unknown`
 * for everything that does not say so — a timeout, a reset, a 429, a 5xx, an answer it cannot read. `sendMessage` takes
 * no idempotency key, so an `unknown` send is never sent again.
 */
import type { EgressHttp } from '@zarel-ai/egress-http';

const API = 'https://api.telegram.org';

/** A Bot API token: the bot's numeric id, a colon, and the secret part. Nothing here can break out of a URL path segment. */
const BOT_TOKEN_SHAPE = /^[0-9]{1,20}:[A-Za-z0-9_-]{20,}$/;

export type TelegramSendResult =
    | { readonly outcome: 'accepted'; readonly messageId: string }
    | { readonly outcome: 'refused' }
    | { readonly outcome: 'unknown' };

export type TelegramCallResult<T> =
    | { readonly outcome: 'ok'; readonly value: T }
    | { readonly outcome: 'refused' }
    | { readonly outcome: 'unknown' };

export interface TelegramBotIdentity {
    readonly id: string;
    readonly username: string;
}

export interface TelegramBotClient {
    /** Send `text` to the private conversation of the user `userId` (there the conversation's id is the user's). */
    sendText(userId: string, text: string): Promise<TelegramSendResult>;
    /** Who the token is: refused when Telegram does not know it. */
    getMe(): Promise<TelegramCallResult<TelegramBotIdentity>>;
    /** Point the bot's updates at `url`, each carrying `secretToken` in `X-Telegram-Bot-Api-Secret-Token`. */
    setWebhook(url: string, secretToken: string): Promise<TelegramCallResult<undefined>>;
    deleteWebhook(): Promise<TelegramCallResult<undefined>>;
}

export interface TelegramBotClientOptions {
    readonly http: EgressHttp;
    readonly botToken: string;
}

/** `setWebhook` and `deleteWebhook` answer `true`. */
const acknowledged = (result: unknown): readonly [undefined] | undefined => (result === true ? [undefined] : undefined);

interface Answer { readonly status: number; readonly body: unknown }

export function createTelegramBotClient(options: TelegramBotClientOptions): TelegramBotClient {
    if (!BOT_TOKEN_SHAPE.test(options.botToken)) throw new Error('the bot token is not a Telegram Bot API token');
    const base = `${API}/bot${options.botToken}`;

    /** One call: the answer, or null when no answer arrived. A thrown error is never read. */
    async function call(method: 'GET' | 'POST', name: string, payload?: Record<string, unknown>): Promise<Answer | null> {
        let response;
        try {
            response = await options.http.send({
                method,
                url: `${base}/${name}`,
                headers: payload === undefined ? {} : { 'content-type': 'application/json' },
                ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
            });
        } catch {
            return null;
        }
        let body: unknown = null;
        try { body = JSON.parse(response.body); } catch { body = null; }
        return { status: response.status, body };
    }

    /** The 4xx band Telegram answers when it will not do what was asked. A 429 is the one 4xx that says "later". */
    const refusedBy = (answer: Answer): boolean => answer.status >= 400 && answer.status < 500 && answer.status !== 429;

    /** The `result` of an answer that says `ok: true`, or undefined. */
    function resultOf(answer: Answer): unknown {
        const body = answer.body;
        if (answer.status !== 200 || typeof body !== 'object' || body === null) return undefined;
        const record = body as Record<string, unknown>;
        return record['ok'] === true ? (record['result'] ?? null) : undefined;
    }

    async function management<T>(method: 'GET' | 'POST', name: string, payload: Record<string, unknown> | undefined, read: (result: unknown) => readonly [T] | undefined): Promise<TelegramCallResult<T>> {
        const answer = await call(method, name, payload);
        if (answer === null) return { outcome: 'unknown' };
        const result = resultOf(answer);
        if (result !== undefined) {
            const value = read(result);
            return value === undefined ? { outcome: 'unknown' } : { outcome: 'ok', value: value[0] };
        }
        return refusedBy(answer) ? { outcome: 'refused' } : { outcome: 'unknown' };
    }

    return {
        async sendText(userId: string, text: string): Promise<TelegramSendResult> {
            const answer = await call('POST', 'sendMessage', { chat_id: userId, text });
            if (answer === null) return { outcome: 'unknown' };
            const result = resultOf(answer);
            if (result !== undefined) {
                const id = typeof result === 'object' && result !== null ? (result as Record<string, unknown>)['message_id'] : undefined;
                return typeof id === 'number' && Number.isSafeInteger(id) ? { outcome: 'accepted', messageId: String(id) } : { outcome: 'unknown' };
            }
            return refusedBy(answer) ? { outcome: 'refused' } : { outcome: 'unknown' };
        },

        getMe: (): Promise<TelegramCallResult<TelegramBotIdentity>> => management('GET', 'getMe', undefined, (result) => {
            if (typeof result !== 'object' || result === null) return undefined;
            const { id, username } = result as Record<string, unknown>;
            return typeof id === 'number' && Number.isSafeInteger(id) && typeof username === 'string' ? [{ id: String(id), username }] : undefined;
        }),

        // Only a private message is a turn (the adapter ignores the rest), so only `message` updates are asked for.
        setWebhook: (url: string, secretToken: string): Promise<TelegramCallResult<undefined>> => management('POST', 'setWebhook', { url, secret_token: secretToken, allowed_updates: ['message'], drop_pending_updates: false }, acknowledged),

        deleteWebhook: (): Promise<TelegramCallResult<undefined>> => management('POST', 'deleteWebhook', { drop_pending_updates: false }, acknowledged),
    };
}

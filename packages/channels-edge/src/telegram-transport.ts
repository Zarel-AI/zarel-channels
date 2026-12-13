// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The Telegram transport as the channels edge runs it for one channel: the adapter over custody-backed secrets and parties,
 * and the registration of the webhook. Nothing here is held: the adapter asks custody for the secret token or the bot token at the moment
 * it needs it, and the edge's process keeps neither.
 */

import type { PartyLocaleHint } from '@zarel-ai/channels';
import { TELEGRAM_SECRET_HEADER, TELEGRAM_SECRET_TOKEN_SHAPE, TelegramAdapter, createTelegramBotClient, type TelegramBotClient } from '@zarel-ai/channels';
import type { DeliveryVerdict, TransportFactory } from './transport.js';

export const telegram: TransportFactory = ({ scope, custody, duplex, http, now }) => {
    const adapter = new TelegramAdapter({
        channel_name: scope.channel,
        secretToken: async (): Promise<string> => (await custody.webhook(scope)).secret,
        bot: async (): Promise<TelegramBotClient> => createTelegramBotClient({ http, botToken: (await custody.sendCredential(scope)).token }),
        parties: {
            remember: async (userId): Promise<string> => await custody.introduce(scope, userId),
            recipientOf: async (partyRef): Promise<string | null> => await custody.recipientOf(scope, partyRef),
            recordLocaleHint: async (partyRef, hint): Promise<void> => { await custody.recordInbound(scope, partyRef, now(), hint); },
            localeHintOf: async (partyRef): Promise<PartyLocaleHint | null> => (await custody.reachOf(scope, partyRef))?.localeHint ?? null,
        },
    }, duplex);
    return {
        handleWebhook: async (rawBody, headers): Promise<DeliveryVerdict> => {
            const answer = await adapter.handleWebhook(rawBody, headers[TELEGRAM_SECRET_HEADER]);
            if (answer.accepted) return 'accepted';
            return answer.refusal === 'secret' ? 'forbidden' : 'unreadable';
        },
        sender: adapter,
        register: async (url): Promise<'registered' | 'refused' | 'unknown'> => {
            const { botToken, webhookSecret } = await custody.registration(scope);
            // Telegram refuses a secret outside its own shape; asking it to register one would only be told so.
            if (!TELEGRAM_SECRET_TOKEN_SHAPE.test(webhookSecret)) return 'refused';
            const set = await createTelegramBotClient({ http, botToken }).setWebhook(url, webhookSecret);
            return set.outcome === 'ok' ? 'registered' : set.outcome;
        },
    };
};


// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The Telegram Bot API transport descriptor — the physics of a conversation held through a bot. It imports only
 * `@zarel-ai/channel-port` and reaches a composition root through `INSTALLED_TRANSPORTS`, never by name.
 *
 * Text only: it carries conversations, and a reply is the reply's text — no document (`docs/policies/channels.md` §2).
 */
import { TransportDescriptorSchema, TELEGRAM_USER_ID_NAMESPACE, type TransportDescriptor } from '@zarel-ai/channel-port';

export const TELEGRAM_BOT_DESCRIPTOR: TransportDescriptor = TransportDescriptorSchema.parse({
    transport: 'telegram-bot',
    // A party is keyed by the numeric user id Telegram sends on every update, never a username the user may change.
    namespace: TELEGRAM_USER_ID_NAMESPACE,
    // A bot may write to a user who has written to it, at any time: there is no window and no template.
    delivery_constraint_class: 'none',
    // A bot cannot write first to a user who never wrote to it (the Bot API refuses it), so a message that is not a reply reaches only a party that did.
    initiation: { kind: 'prior_contact' },
    reachable_by: [],
    template_fields: [],
    // Telegram reports the person's `language_code` with every update.
    locale_hint: 'language',
    // The Bot API answers a send with the message id and no later receipt: the provider attests the inbound crossing
    // (the secret-token header), the runtime attests everything else.
    attestation: ['channel_provider', 'runtime'],
    message_id_shape: 'opaque',
    egress_mode: 'directive',
    default_audience: 'human',
    carries: ['conversation'],
    // The bot token from @BotFather; the secret Telegram sends back on every delivery is custody's to generate.
    credential: [{ field: 'bot_token', role: 'token' }, { field: 'webhook_secret', role: 'generated_verifier' }],
    version: 1,
});

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The Telegram Bot API transport descriptor — the physics of a conversation held through a bot. It imports only
 * `@zarel-ai/channel-port` and reaches a composition root through `INSTALLED_TRANSPORTS`, never by name.
 *
 * Text only: it carries conversations, and a reply is the reply's text — no document (`docs/policies/channels.md` §2). A message
 * can carry buttons, which is where an approver decides (channels §6).
 */
import { TransportDescriptorSchema, TELEGRAM_USER_ID_NAMESPACE, type TransportDescriptor } from '@zarel-ai/channel-port';

export const TELEGRAM_BOT_DESCRIPTOR: TransportDescriptor = TransportDescriptorSchema.parse({
    transport: 'telegram-bot',
    // A party is keyed by the numeric user id Telegram sends on every update from a person, never a username the user may change.
    namespace: TELEGRAM_USER_ID_NAMESPACE,
    // A bot may write to a user who has written to it, at any time: there is no window and no template.
    delivery_constraint_class: 'none',
    // A bot cannot write first to a user who never wrote to it (the Bot API refuses it), so a message that is not a reply reaches only a party that did.
    initiation: { kind: 'prior_contact' },
    reachable_by: [],
    template_fields: [],
    // Telegram may send the person's `language_code` (an IETF tag) on an update from them: a hint, taken when it is present.
    locale_hint: 'language',
    // The Bot API answers a send with the message id and no later receipt: the provider attests the inbound crossing
    // (the secret-token header), the runtime attests everything else.
    attestation: ['channel_provider', 'runtime'],
    message_id_shape: 'opaque',
    egress_mode: 'directive',
    default_audience: 'human',
    carries: ['conversation'],
    // A message carries an inline keyboard, and a press of one of its buttons comes back as a `callback_query` with the
    // button's `callback_data`, which Telegram holds to 1–64 bytes.
    actions: { kind: 'buttons', max_data_bytes: 64 },
    // A message's text is 1–4096 characters (the Bot API's `sendMessage` and `editMessageText`), counted in UTF-16.
    max_text_length: 4096,
    // The bot token from @BotFather; the secret Telegram sends back on every delivery is custody's to generate.
    credential: [{ field: 'bot_token', role: 'token' }, { field: 'webhook_secret', role: 'generated_verifier' }],
    version: 1,
});

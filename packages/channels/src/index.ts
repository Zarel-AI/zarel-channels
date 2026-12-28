// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * @zarel-ai/channels — Zarel Channels edge machinery + first-party adapters.
 *
 * A channel adapter is a headless conversation client (one per party) over the
 * @zarel-ai/sdk duplex surface — the SAME single governed ingress every caller
 * uses (QI-002: this package imports ONLY @zarel-ai/sdk + @zarel-ai/channel-port).
 */
export { ChannelDuplexClient } from './duplex-client.js';
export type {
    ChannelDuplexClientDeps,
    ChannelOpsClient,
    PartyTurnClient,
    DirectiveSender,
    PartyLocaleHint,
    PartyAction,
    PartyActionAnswer,
    Subscription,
} from './duplex-client.js';

// ADR-0133 — the WhatsApp Cloud API adapter (the launch transport).
export { WhatsAppAdapter, verifyXHubSignature } from './infrastructure/whatsapp/whatsapp-adapter.js';
export type {
    WhatsAppAdapterConfig,
    WhatsAppInbound,
    WhatsAppGraphClient,
    WhatsAppPartyStore,
    WhatsAppUserIdChange,
    WhatsAppWebhookAnswer,
} from './infrastructure/whatsapp/whatsapp-adapter.js';

export { createWhatsAppGraphClient } from './infrastructure/whatsapp/whatsapp-graph-client.js';
export type { WhatsAppGraphClientOptions } from './infrastructure/whatsapp/whatsapp-graph-client.js';
export type { WhatsAppSendResult } from './infrastructure/whatsapp/whatsapp-adapter.js';

// ADR-0133 D2 — the transport descriptor this adapter ships. A composition root takes it through
// the light `@zarel-ai/channels/installed-transports` subpath (WITHOUT the sdk-backed edge
// machinery above), as one member of the installed set, never by name.
export { WHATSAPP_CLOUD_DESCRIPTOR } from './transport-descriptor.js';
export { TELEGRAM_BOT_DESCRIPTOR } from './infrastructure/telegram/telegram-descriptor.js';
export { SMTP_RELAY_DESCRIPTOR } from './infrastructure/email/smtp-relay-descriptor.js';
export { SmtpRelaySender, splitSubject } from './infrastructure/email/smtp-relay-sender.js';
export type { SmtpRelayCredential } from './infrastructure/email/smtp-relay-sender.js';
export { INSTALLED_TRANSPORTS } from './installed-transports.js';

// The Telegram Bot API adapter (docs/policies/channels.md): the edge process drives both legs through it.
export { TelegramAdapter, TELEGRAM_SECRET_HEADER, TELEGRAM_SECRET_TOKEN_SHAPE } from './infrastructure/telegram/telegram-adapter.js';
export type { TelegramAdapterConfig, TelegramPartyStore, TelegramWebhookAnswer } from './infrastructure/telegram/telegram-adapter.js';
export { createTelegramBotClient } from './infrastructure/telegram/telegram-bot-client.js';
export type { TelegramBotClient, TelegramBotClientOptions, TelegramButton, TelegramBotIdentity, TelegramCallResult, TelegramSendResult } from './infrastructure/telegram/telegram-bot-client.js';

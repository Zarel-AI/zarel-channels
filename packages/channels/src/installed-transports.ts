// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The adapter transports this deployment ships — declared ONCE, here, in the channels layer.
 *
 * The runtime names no vendor (`docs/policies/channels.md`). A composition root that has to
 * validate a channel's `transport` against the adapters that exist (the contract plane's write
 * validator) assembles `createTransportResolver(INSTALLED_TRANSPORTS)` from this list, and never
 * from a descriptor of its own choosing. Shipping an adapter is adding its descriptor here; no
 * runtime source changes.
 *
 * It lives on the light `@zarel-ai/channels/installed-transports` subpath, which imports only
 * `@zarel-ai/channel-port` (never the SDK-backed edge adapter), so the contract plane takes the
 * physics without the edge machinery. It is the ONE module of this package a runtime source may
 * import (the `runtime-reaches-channels-only-for-its-transports` dependency rule).
 */
import type { TransportDescriptor } from '@zarel-ai/channel-port';
import { WHATSAPP_CLOUD_DESCRIPTOR } from './transport-descriptor.js';
import { SMTP_DESCRIPTOR } from './infrastructure/email/smtp-descriptor.js';
import { SMTP_RELAY_DESCRIPTOR } from './infrastructure/email/smtp-relay-descriptor.js';
import { TELEGRAM_BOT_DESCRIPTOR } from './infrastructure/telegram/telegram-descriptor.js';

export const INSTALLED_TRANSPORTS: readonly TransportDescriptor[] = Object.freeze([WHATSAPP_CLOUD_DESCRIPTOR, SMTP_DESCRIPTOR, SMTP_RELAY_DESCRIPTOR, TELEGRAM_BOT_DESCRIPTOR]);

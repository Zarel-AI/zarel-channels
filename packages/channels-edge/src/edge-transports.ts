// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/** The transports this edge runs, by the id their descriptor declares. */

import { SMTP_RELAY_DESCRIPTOR, TELEGRAM_BOT_DESCRIPTOR, WHATSAPP_CLOUD_DESCRIPTOR } from '@zarel-ai/channels';
import { smtpRelay } from './smtp-relay-transport.js';
import { telegram } from './telegram-transport.js';
import type { TransportFactory } from './transport.js';
import { whatsapp } from './whatsapp-transport.js';

export const EDGE_TRANSPORTS: ReadonlyMap<string, TransportFactory> = new Map([
    [TELEGRAM_BOT_DESCRIPTOR.transport, telegram],
    [WHATSAPP_CLOUD_DESCRIPTOR.transport, whatsapp],
    [SMTP_RELAY_DESCRIPTOR.transport, smtpRelay],
]);

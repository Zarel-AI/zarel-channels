// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The delivery transports this deployment can use (ADR-0148 D6), from its configuration.
 *
 * Its own light subpath, `@zarel-ai/channels/installed-deliveries`: edge-custody, the one operator
 * of the delivery port, takes it; nothing that only validates a transport's name (the contract plane)
 * loads an SMTP client for it.
 *
 * The runtime holds this set and never a member by name: custody asks it for a recovery method's
 * KIND. A transport whose configuration is absent is not in the set — a deployment with no SMTP
 * server delivers no email, and no tenant of it is offered email recovery — while a configuration
 * that is present and incomplete refuses to start the process (fail closed, never a guess).
 */
import type { DeliveryKind, DeliveryTransport } from '@zarel-ai/channel-port';
import { createSmtpTransport } from './infrastructure/email/smtp-transport.js';

export type InstalledDeliveries = ReadonlyMap<DeliveryKind, DeliveryTransport>;

const DEFAULT_TIMEOUT_MS = 10_000;

export function installedDeliveries(env: Readonly<Record<string, string | undefined>>): InstalledDeliveries {
    const deliveries = new Map<DeliveryKind, DeliveryTransport>();
    const host = env.ZAREL_SMTP_HOST?.trim();
    if (host !== undefined && host !== '') {
        const from = env.ZAREL_SMTP_FROM?.trim();
        if (from === undefined || from === '') throw new Error('ZAREL_SMTP_HOST is set and ZAREL_SMTP_FROM is not: an email needs a sender');
        const port = Number(env.ZAREL_SMTP_PORT ?? '587');
        if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`ZAREL_SMTP_PORT is not a port: ${env.ZAREL_SMTP_PORT}`);
        const secure = env.ZAREL_SMTP_SECURE ?? 'false';
        if (secure !== 'true' && secure !== 'false') throw new Error(`ZAREL_SMTP_SECURE must be true or false, got ${secure}`);
        const user = env.ZAREL_SMTP_USER?.trim() || null;
        const smtp = createSmtpTransport({
            host, port, secure: secure === 'true', user, password: user === null ? null : (env.ZAREL_SMTP_PASSWORD ?? ''),
            from, timeoutMs: DEFAULT_TIMEOUT_MS,
        });
        deliveries.set(smtp.kind, smtp);
    }
    return deliveries;
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The delivery port (ADR-0148 D6) — how a one-off message reaches a person's address.
 *
 * A conversation leaves through the directive outbox, tied to a turn. A DELIVERY is something else:
 * a verification code, a recovery code, a security notice, sent to an address the shard's custody
 * holds, and to nothing else. Only custody holds addresses, so only custody operates this port; each
 * transport that delivers is an adapter of it, shipped by an adapter package and reached through the
 * installed set, never by name.
 *
 * An address is passed to `send` and to nothing else: a failure names a reason, never the address.
 */

import type { DeliveryKind } from './descriptor.js';

/** One message, already rendered in the person's language. Plain text always; HTML optional. */
export interface DeliveryMessage {
    /** The sender's display name: the application's name, never the platform's. */
    readonly fromName: string;
    readonly subject: string;
    readonly text: string;
    readonly html?: string;
}

/**
 * Why a send failed. `transient` may succeed if tried again (the server is down, a timeout);
 * `permanent` will not (the address is refused). `reason` is safe to log: it never carries the
 * address or the message.
 */
export interface DeliveryFailure {
    readonly kind: 'transient' | 'permanent';
    readonly reason: string;
}

export type DeliveryOutcome =
    | { readonly ok: true; readonly messageId: string }
    | { readonly ok: false; readonly failure: DeliveryFailure };

/** A transport that delivers one kind of recovery method. */
export interface DeliveryTransport {
    readonly kind: DeliveryKind;
    /** The address namespace its addresses canonicalize into — what their pseudonym is derived in. */
    readonly namespace: string;
    /** The address's canonical form in this kind's namespace, or null when it is not one. */
    canonicalize(raw: string): string | null;
    send(address: string, message: DeliveryMessage): Promise<DeliveryOutcome>;
}

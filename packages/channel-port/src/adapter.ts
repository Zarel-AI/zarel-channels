// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * ChannelAdapter — the duplex port a transport implementation fulfils
 * (ADR-0133 §B.4). Leg 1: verify provider authenticity (fail-closed),
 * canonicalize, pseudonymize, post the turn through the single governed
 * ingress. Leg 2: claim (fetch), send channel-legally, report send_result.
 */

import type { TransportDescriptor } from './descriptor.js';
import type { PartyRef } from './party-ref.js';
import type { Directive, SendResult } from './wire.js';

export interface InboundMessage {
    /** Provider message id (wamid, RFC 5322 Message-ID, …) or adapter-minted UUID. */
    readonly channelMessageId: string;
    /** RAW channel-native address — edge-only, never crosses into the runtime. */
    readonly address: string;
    readonly text: string;
    readonly providerTimestamp?: string;
}

export interface WindowState {
    readonly open: boolean;
    readonly expiresAt?: string;
}

export interface ChannelAdapter {
    readonly descriptor: TransportDescriptor;

    /** Transport authenticity — fail-closed: false means DROP before any runtime call. */
    verifySignature(rawBody: Uint8Array, headers: Readonly<Record<string, string>>): boolean;

    /** Parse a verified provider payload into inbound messages. */
    parseInbound(rawBody: Uint8Array): ReadonlyArray<InboundMessage>;

    /** The namespace's ONE canonical address form (gated by its vectors). */
    canonicalize(rawAddress: string): string;

    /** Channel-legal send state for a party (e.g. the WhatsApp 24h window). */
    windowState(partyRef: PartyRef, nowIso: string): WindowState;

    /** Deliver a claimed directive's body; the adapter NEVER invents content. */
    send(directive: Directive, body: string, address: string): Promise<SendResult>;
}

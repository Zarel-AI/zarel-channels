// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * PartyRef — the keyed pseudonym of a channel-native identity (ADR-0133 §B.3).
 *
 * `party_ref = HMAC-SHA256(k, len(namespace) ‖ namespace ‖ len(address) ‖ address)`
 * over the namespace's CANONICAL address form. The length-prefixed encoding
 * makes injectivity a property of the encoding, not of the namespace
 * vocabulary happening to be prefix-free. Namespace-keyed, never
 * channel-keyed: one human = one pseudonym per (tenant, namespace).
 *
 * The runtime speaks in these refs only; raw addresses stay at the edge
 * (QI-001). The 64-lowercase-hex shape structurally refuses address-shaped
 * values in every schema that embeds it.
 */

import { createHmac } from 'node:crypto';
import { z } from 'zod';

export const PARTY_REF_PATTERN = /^[0-9a-f]{64}$/;

export const PartyRefSchema = z.string().regex(PARTY_REF_PATTERN).brand<'PartyRef'>();
export type PartyRef = z.infer<typeof PartyRefSchema>;

/**
 * `len(value) ‖ value` (4-byte big-endian length prefix). The injectivity primitive
 * shared by party_ref (B.3) and the idempotency key (FR-C03): the length prefix makes
 * concatenation unambiguous regardless of the vocabulary being prefix-free.
 */
export const lengthPrefixed = (value: string): Buffer => {
    const bytes = Buffer.from(value, 'utf8');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(bytes.length);
    return Buffer.concat([len, bytes]);
};

/**
 * Derive a PartyRef from a derivation key, an address-namespace id, and the
 * CANONICAL address form. Callers must canonicalize first (the namespace's
 * vectors gate that, see `assertNamespaceVectors`).
 */
export function derivePartyRef(key: Uint8Array, namespace: string, address: string): PartyRef {
    const digest = createHmac('sha256', key)
        .update(Buffer.concat([lengthPrefixed(namespace), lengthPrefixed(address)]))
        .digest('hex');
    return PartyRefSchema.parse(digest);
}

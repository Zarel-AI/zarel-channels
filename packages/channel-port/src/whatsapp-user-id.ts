// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The `whatsapp-user-id` address namespace (`docs/policies/channels.md` §4) — identity math,
 * immutable: a change of the canonical form is a new namespace, never an update of this one.
 *
 * Its address is the business-scoped user ID (BSUID) Meta sends on every WhatsApp webhook since
 * April 2026 (`from_user_id` on a message, `user_id` on a contact): an ISO 3166 alpha-2 country
 * code, a period, then up to 128 alphanumeric characters (`US.13491208655302741918`). Meta sends
 * it whether or not it may share the user's phone, which a user with a username withholds, so it
 * is the one address a WhatsApp party always has. Meta refuses a BSUID with any character changed,
 * so the canonical form is the value as sent, trimmed, and nothing is folded.
 *
 * It is declared here, beside `email`, so the first-party adapter and a gateway a tenant brings derive
 * one `party_ref` per user from one canonicalizer.
 */
import type { AddressNamespace } from './namespaces.js';

export const WHATSAPP_USER_ID_NAMESPACE = 'whatsapp-user-id';

const SHAPE = /^[A-Z]{2}\.[A-Za-z0-9]{1,128}$/;

/** The canonical form of `raw` in the `whatsapp-user-id` namespace, or null when `raw` is not a BSUID. */
export function canonicalizeWhatsAppUserId(raw: string): string | null {
    const canonical = raw.trim();
    return SHAPE.test(canonical) ? canonical : null;
}

export const WHATSAPP_USER_ID_ADDRESS_NAMESPACE: AddressNamespace = {
    namespace: WHATSAPP_USER_ID_NAMESPACE as AddressNamespace['namespace'],
    canonical_form: 'the business-scoped user ID as Meta sends it, trimmed: CC.alphanumerics',
    vectors: [
        { input: 'US.13491208655302741918', canonical: 'US.13491208655302741918' },
        { input: '  AR.8814402277310055\n', canonical: 'AR.8814402277310055' },
        { input: 'BR.aZ09xY', canonical: 'BR.aZ09xY' },
    ],
};

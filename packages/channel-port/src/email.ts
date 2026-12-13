// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The `email` address namespace (ADR-0133 D3; ADR-0148 D6) — identity math, immutable: a change of
 * the canonical form is a new namespace, never an update of this one.
 *
 * Canonical form: trimmed, Unicode NFC, lowercased whole, `local@domain` with exactly one `@`, a dot
 * in the domain, no whitespace or control characters, at most 254 bytes. Lowercasing the local part
 * is a deliberate over-merge (RFC 5321 lets a server treat it as case-sensitive; no real one does):
 * two spellings one mailbox receives must pseudonymize alike. Nothing provider-specific is folded —
 * dots and `+tags` are different mailboxes on most servers.
 */

import type { AddressNamespace } from './namespaces.js';

export const EMAIL_NAMESPACE = 'email';

const MAX_BYTES = 254;
const SHAPE = /^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+\.[^\s@\p{Cc}.]+$/u;

/** The canonical form of `raw` in the `email` namespace, or null when `raw` is not an address. */
export function canonicalizeEmail(raw: string): string | null {
    const canonical = raw.trim().normalize('NFC').toLowerCase();
    if (Buffer.byteLength(canonical, 'utf8') > MAX_BYTES) return null;
    if (!SHAPE.test(canonical)) return null;
    if (canonical.split('@')[1]?.split('.').some((label) => label.length === 0)) return null;
    return canonical;
}

export const EMAIL_ADDRESS_NAMESPACE: AddressNamespace = {
    namespace: EMAIL_NAMESPACE as AddressNamespace['namespace'],
    canonical_form: 'trimmed, Unicode NFC, lowercased whole: local@domain',
    vectors: [
        { input: 'Ana@Example.COM', canonical: 'ana@example.com' },
        { input: '  ana@example.com\t', canonical: 'ana@example.com' },
        { input: 'José@example.com', canonical: 'josé@example.com' },
        { input: 'ana+recovery@example.com', canonical: 'ana+recovery@example.com' },
        { input: 'a.n.a@example.com', canonical: 'a.n.a@example.com' },
    ],
};

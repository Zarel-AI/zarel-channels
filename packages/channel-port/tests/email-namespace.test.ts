// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0148 D6 — the `email` namespace is identity math: its canonicalizer passes its own vectors, and
 * what is not an address is refused rather than canonicalized into one.
 */
import { describe, it, expect } from '@jest/globals';
import { EMAIL_ADDRESS_NAMESPACE, assertNamespaceVectors, canonicalizeEmail } from '../src/index';

describe('the email namespace', () => {
    it('passes its own canonicalization vectors', () => {
        const result = assertNamespaceVectors(EMAIL_ADDRESS_NAMESPACE.vectors, (raw) => canonicalizeEmail(raw) ?? '<refused>');
        expect(result.failures).toEqual([]);
        expect(result.ok).toBe(true);
    });

    it('refuses what is not an address', () => {
        for (const raw of ['', 'ana', 'ana@', '@example.com', 'ana@example', 'ana @example.com', 'a@b@example.com', 'ana@example..com', 'ana@.com', `${'a'.repeat(250)}@example.com`]) {
            expect(canonicalizeEmail(raw)).toBeNull();
        }
    });

    it('keeps what are different mailboxes different', () => {
        expect(canonicalizeEmail('ana+x@example.com')).not.toBe(canonicalizeEmail('ana@example.com'));
        expect(canonicalizeEmail('a.na@example.com')).not.toBe(canonicalizeEmail('ana@example.com'));
    });
});

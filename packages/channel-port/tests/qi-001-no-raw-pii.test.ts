// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * QI-001 fitness gate (spec 20260712-184549-channels-architecture, plan QI-2).
 *
 * No raw PII in the runtime:
 *   1. The PartyRef pseudonymizer is HMAC-SHA256 over the LENGTH-PREFIXED
 *      (namespace, address) encoding — injectivity is a property of the
 *      encoding, and the derivation matches the ruled preimage exactly.
 *   2. PartyRef values are shape-constrained (64 lowercase hex) so wire/audit
 *      schemas REFUSE address-shaped values (E.164 / email) structurally.
 *   3. The namespace vector harness exists: every namespace object ships
 *      canonicalization vectors (same human, one ref) and a conforming
 *      canonicalizer must reproduce them.
 *
 * Written RED (T004) before the implementation (T022).
 */

import { createHmac } from 'node:crypto';

// Read through an index signature, not through the module's declared exports: the
// assertions below probe for symbols BY NAME, so a rename shows up as a failing
// assertion rather than as a compile error. (It was a `require` for the same reason
// while the module did not exist yet — T004 was written before T022 implemented it.)
import * as portModule from '../src/index';

const port = portModule as unknown as Record<string, unknown>;

type DerivePartyRef = (kTenant: Buffer, namespace: string, address: string) => string;
type SafeParse = { safeParse: (v: unknown) => { success: boolean } };
type AssertVectors = (
    vectors: ReadonlyArray<{ input: string; canonical: string }>,
    canonicalize: (raw: string) => string,
) => { ok: boolean; failures: ReadonlyArray<{ input: string; expected: string; actual: string }> };

const lengthPrefixed = (namespace: string, address: string): Buffer => {
    const ns = Buffer.from(namespace, 'utf8');
    const addr = Buffer.from(address, 'utf8');
    const lenNs = Buffer.alloc(4);
    lenNs.writeUInt32BE(ns.length);
    const lenAddr = Buffer.alloc(4);
    lenAddr.writeUInt32BE(addr.length);
    return Buffer.concat([lenNs, ns, lenAddr, addr]);
};

describe('QI-001 — no raw PII in the runtime', () => {
    const key = Buffer.from('11'.repeat(32), 'hex');

    it('derivePartyRef implements HMAC-SHA256 over the length-prefixed preimage', () => {
        const derivePartyRef = port.derivePartyRef as DerivePartyRef;
        expect(typeof derivePartyRef).toBe('function');
        const expected = createHmac('sha256', key)
            .update(lengthPrefixed('e164', '+5491122334455'))
            .digest('hex');
        expect(derivePartyRef(key, 'e164', '+5491122334455')).toBe(expected);
    });

    it('injectivity is a property of the encoding (no boundary ambiguity)', () => {
        const derivePartyRef = port.derivePartyRef as DerivePartyRef;
        expect(typeof derivePartyRef).toBe('function');
        expect(derivePartyRef(key, 'ab', 'c')).not.toBe(derivePartyRef(key, 'a', 'bc'));
    });

    it('PartyRefSchema refuses address-shaped values and accepts derived refs', () => {
        const schema = port.PartyRefSchema as SafeParse;
        expect(schema).toBeDefined();
        expect(schema.safeParse('+5491122334455').success).toBe(false); // E.164
        expect(schema.safeParse('ana.perez@example.com').success).toBe(false); // email
        expect(schema.safeParse('11 2233 4455').success).toBe(false); // spaced phone
        const derivePartyRef = port.derivePartyRef as DerivePartyRef;
        expect(schema.safeParse(derivePartyRef(key, 'e164', '+5491122334455')).success).toBe(true);
    });

    it('wire DTO schemas refuse address-shaped recipient refs', () => {
        const directive = port.DirectiveSchema as SafeParse;
        expect(directive).toBeDefined();
        const base = {
            id: '4dc0f8a9-42f5-4a41-94a3-0f8a4dc0f8a9',
            channel_name: 'mesa-de-ayuda',
            content_ref: 'ab'.repeat(32),
            delivery_mode: 'freeform',
            correlation: { session_key: 's-1', turn_seq: 1 },
        };
        const derivePartyRef = port.derivePartyRef as DerivePartyRef;
        const ok = directive.safeParse({
            ...base,
            recipient_ref: derivePartyRef(key, 'e164', '+5491122334455'),
        });
        expect(ok.success).toBe(true);
        expect(directive.safeParse({ ...base, recipient_ref: '+5491122334455' }).success).toBe(false);
        expect(directive.safeParse({ ...base, recipient_ref: 'ana@example.com' }).success).toBe(false);
    });

    it('the namespace vector harness verifies canonicalizers (same human, one ref)', () => {
        const assertVectors = port.assertNamespaceVectors as AssertVectors;
        expect(typeof assertVectors).toBe('function');
        const vectors = [
            { input: '+54 9 11 2233-4455', canonical: '+5491122334455' },
            { input: '+5491122334455', canonical: '+5491122334455' },
        ];
        const good = (raw: string): string => `+${raw.replace(/[^0-9]/g, '')}`;
        const bad = (raw: string): string => raw.trim();
        expect(assertVectors(vectors, good).ok).toBe(true);
        const failed = assertVectors(vectors, bad);
        expect(failed.ok).toBe(false);
        expect(failed.failures.length).toBeGreaterThan(0);
    });
});

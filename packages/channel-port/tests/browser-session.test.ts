// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0133 §B.2/§B.3 — the Desk (browser-session) vocabulary: the built-in
 * `browser-session` namespace (canonical = the UUID verbatim, no PII) as CODE, not a
 * seeded registry. Must stay in lockstep with the channels capability bundle
 * (`@zarel-ai/channels-capability`, the `desk` channel) — which is where
 * `contracts/channel-defaults.yaml` went when T025 deleted it.
 */
import { describe, it, expect } from '@jest/globals';
import {
    BROWSER_SESSION_NAMESPACE,
    DESK_CHANNEL,
    canonicalizeBrowserSession,
    assertNamespaceVectors,
    derivePartyRef,
} from '../src/index';

describe('browser-session (Desk) vocabulary', () => {
    it('exposes the registry-declared namespace + the desk channel id', () => {
        expect(BROWSER_SESSION_NAMESPACE).toBe('browser-session');
        expect(DESK_CHANNEL).toBe('desk');
    });

    it('canonicalizes a browser-session UUID VERBATIM (identity — no PII, no normalization)', () => {
        const uuid = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
        expect(canonicalizeBrowserSession(uuid)).toBe(uuid);
        // conformance against the registry vector (same human → one ref)
        const result = assertNamespaceVectors(
            [{ input: uuid, canonical: uuid }],
            canonicalizeBrowserSession,
        );
        expect(result.ok).toBe(true);
    });

    it('one session UUID ⇒ one stable party_ref under the browser-session namespace', () => {
        const key = Buffer.alloc(32, 9);
        const uuid = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
        const ref = derivePartyRef(key, BROWSER_SESSION_NAMESPACE, canonicalizeBrowserSession(uuid));
        expect(ref).toMatch(/^[0-9a-f]{64}$/);
        expect(derivePartyRef(key, BROWSER_SESSION_NAMESPACE, canonicalizeBrowserSession(uuid))).toBe(ref);
    });
});

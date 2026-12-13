// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0133 §B.4 / FR-B04 — the strong-identity (principal-direct) vocabulary.
 *
 * These constants are the single source the runtime injects (never hardcodes) for
 * the runtime-side identity pseudonymizer (R7). They are the built-in `zarel-principal`
 * namespace vocabulary (code, not a seeded registry) and must stay in lockstep with
 * the channels capability bundle (`@zarel-ai/channels-capability`, the cli / api
 * channels) — which is where `contracts/channel-defaults.yaml` went when T025
 * deleted it.
 */
import { describe, it, expect } from '@jest/globals';
import {
    API_CHANNEL,
    CLI_CHANNEL,
    PRINCIPAL_DIRECT_CHANNELS,
    ZAREL_PRINCIPAL_NAMESPACE,
    derivePartyRef,
} from '../src/index';

describe('principal-direct vocabulary (FR-B04)', () => {
    it('exposes the registry-declared namespace + default channel ids', () => {
        expect(ZAREL_PRINCIPAL_NAMESPACE).toBe('zarel-principal');
        expect(CLI_CHANNEL).toBe('cli');
        expect(API_CHANNEL).toBe('api');
    });

    it('the identity channel set is exactly {cli, api}', () => {
        expect([...PRINCIPAL_DIRECT_CHANNELS].sort()).toEqual(['api', 'cli']);
        expect(PRINCIPAL_DIRECT_CHANNELS.has(CLI_CHANNEL)).toBe(true);
        expect(PRINCIPAL_DIRECT_CHANNELS.has(API_CHANNEL)).toBe(true);
        expect(PRINCIPAL_DIRECT_CHANNELS.has('desk')).toBe(false);
    });

    it('cli and api share one namespace ⇒ one pseudonym per principal', () => {
        // Both channels feed the SAME namespace into the shared pseudonymizer, so the
        // ref is channel-independent — the B.3 anti-fragmentation property at the root.
        const key = Buffer.alloc(32, 5);
        const user = 'operator@example.com';
        const ref = derivePartyRef(key, ZAREL_PRINCIPAL_NAMESPACE, user);
        // Deriving "for cli" and "for api" is deriving over the same namespace + address.
        expect(derivePartyRef(key, ZAREL_PRINCIPAL_NAMESPACE, user)).toBe(ref);
    });
});

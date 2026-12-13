// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { describe, it, expect } from '@jest/globals';
import {
    WHATSAPP_USER_ID_ADDRESS_NAMESPACE,
    assertNamespaceVectors,
    canonicalizeWhatsAppUserId,
} from '../src/index';

describe('the whatsapp-user-id namespace', () => {
    it('its canonicalizer holds its vectors', () => {
        expect(assertNamespaceVectors(WHATSAPP_USER_ID_ADDRESS_NAMESPACE.vectors, (raw) => canonicalizeWhatsAppUserId(raw) ?? '')).toEqual({ ok: true, failures: [] });
    });

    // Meta refuses a BSUID with any character changed, so nothing is folded, and a phone is not one.
    it.each(['5491123456789', '+54 9 11 2345-6789', 'us.13491208655302741918', 'US13491208655302741918', 'US.', `US.${'1'.repeat(129)}`, 'US.ENT.11815799212886844830'])(
        '%s is not a user ID', (raw) => {
            expect(canonicalizeWhatsAppUserId(raw)).toBeNull();
        });
});

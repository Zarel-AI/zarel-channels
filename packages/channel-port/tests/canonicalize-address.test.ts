// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { canonicalizeAddress, TELEGRAM_USER_ID_NAMESPACE, WHATSAPP_USER_ID_NAMESPACE, EMAIL_NAMESPACE, BROWSER_SESSION_NAMESPACE } from '../src';

describe('canonicalizeAddress asks a namespace by its id', () => {
    it('canonicalizes in the namespace named, refuses what is not its address, and says when none is held by key', () => {
        expect(canonicalizeAddress(TELEGRAM_USER_ID_NAMESPACE, ' 7000000001\n')).toBe('7000000001');
        expect(canonicalizeAddress(TELEGRAM_USER_ID_NAMESPACE, '@ana')).toBeNull();
        expect(canonicalizeAddress(WHATSAPP_USER_ID_NAMESPACE, 'not a number')).toBeNull();
        expect(canonicalizeAddress(EMAIL_NAMESPACE, ' Ana@Example.COM ')).toBe('ana@example.com');
        expect(canonicalizeAddress(BROWSER_SESSION_NAMESPACE, 'x')).toBeUndefined();
    });
});

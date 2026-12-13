// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0133 D2 (delete-seed) — the built-in transport descriptors are code vocabulary,
 * and egress inline-vs-directive is derivable from built-in membership alone.
 */
import { describe, it, expect } from '@jest/globals';
import {
    WEB_SESSION_TRANSPORT,
    PRINCIPAL_DIRECT_TRANSPORT,
    resolveBuiltinTransport,
    isInlineTransport,
    WEB_SESSION_DESCRIPTOR,
    PRINCIPAL_DIRECT_DESCRIPTOR,
} from '../src';

describe('built-in transport descriptors', () => {
    it('resolves the two built-in surfaces to inline descriptors bound to their namespaces', () => {
        expect(resolveBuiltinTransport(WEB_SESSION_TRANSPORT)).toEqual(WEB_SESSION_DESCRIPTOR);
        expect(resolveBuiltinTransport(PRINCIPAL_DIRECT_TRANSPORT)).toEqual(PRINCIPAL_DIRECT_DESCRIPTOR);
        expect(WEB_SESSION_DESCRIPTOR.egress_mode).toBe('inline');
        expect(WEB_SESSION_DESCRIPTOR.namespace).toBe('browser-session');
        expect(PRINCIPAL_DIRECT_DESCRIPTOR.namespace).toBe('zarel-principal');
    });

    it('returns undefined for a non-built-in (adapter) transport — it holds no adapter descriptor', () => {
        expect(resolveBuiltinTransport('whatsapp-cloud')).toBeUndefined();
    });

    it('isInlineTransport: built-in ⇒ inline, adapter/unknown ⇒ directive', () => {
        expect(isInlineTransport(WEB_SESSION_TRANSPORT)).toBe(true);
        expect(isInlineTransport(PRINCIPAL_DIRECT_TRANSPORT)).toBe(true);
        expect(isInlineTransport('whatsapp-cloud')).toBe(false);
        expect(isInlineTransport('nonexistent')).toBe(false);
    });
});

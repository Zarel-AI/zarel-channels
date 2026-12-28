// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * Where a visitor came from: one source for every way one subscriber's address is written, a
 * pseudonym under the tenant's key, and nothing for what is no address.
 */
import { canonicalizeSourceAddress, derivePartyRef, deriveSourceRef } from '../src/index';

const KEY = Buffer.alloc(32, 7);

describe('canonicalizeSourceAddress', () => {
    it.each([
        ['an IPv4 address', '203.0.113.9', '203.0.113.9'],
        ['the same, mapped into IPv6 by a dual-stack socket', '::ffff:203.0.113.9', '203.0.113.9'],
        ['the same, mapped and spelled in hex', '::FFFF:cb00:7109', '203.0.113.9'],
        ['surrounding space', ' 203.0.113.9 ', '203.0.113.9'],
        ['an IPv6 address, by its /64', '2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
        ['another host of that /64', '2001:0DB8:0001:0002::1', '2001:db8:1:2::/64'],
        ['zeros compressed inside the /64', '2001:db8::9', '2001:db8:0:0::/64'],
        ['the loopback', '::1', '0:0:0:0::/64'],
        ['a zone identifier', 'fe80::1%eth0', 'fe80:0:0:0::/64'],
    ])('%s', (_case, raw, expected) => {
        expect(canonicalizeSourceAddress(raw)).toBe(expected);
    });

    it.each(['', 'unknown', '203.0.113', '203.0.113.9:443', '203.0.113.9, 198.51.100.1', 'example.com'])('%j is no address', (raw) => {
        expect(canonicalizeSourceAddress(raw)).toBeNull();
    });
});

describe('deriveSourceRef', () => {
    it('is one ref for one source and another under another key', () => {
        const ref = deriveSourceRef(KEY, '203.0.113.9');
        expect(ref).toMatch(/^[0-9a-f]{64}$/);
        expect(deriveSourceRef(KEY, '::ffff:203.0.113.9')).toBe(ref);
        expect(deriveSourceRef(KEY, '203.0.113.10')).not.toBe(ref);
        expect(deriveSourceRef(Buffer.alloc(32, 8), '203.0.113.9')).not.toBe(ref);
    });

    it('can never equal a party\'s ref: its namespace is its own', () => {
        expect(derivePartyRef(KEY, 'browser-session', '203.0.113.9')).not.toBe(deriveSourceRef(KEY, '203.0.113.9'));
    });

    it('answers null for what is no address', () => {
        expect(deriveSourceRef(KEY, 'unknown')).toBeNull();
    });
});

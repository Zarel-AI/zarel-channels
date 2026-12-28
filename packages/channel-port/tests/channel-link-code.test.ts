// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * A link code's shape is one fact, read by the runtime that mints and spends it and by every adapter that
 * finds one in its provider's message: 32 random bytes in base64url, which Telegram's `/start` payload carries whole.
 */
import { randomBytes } from 'node:crypto';
import { isLinkableTransport, parseChannelLinkCode } from '../src/binding.js';
import { WEB_SESSION_DESCRIPTOR } from '../src/builtin-transports.js';

describe('parseChannelLinkCode', () => {
    it('reads a code as the runtime mints it', () => {
        const code = randomBytes(32).toString('base64url');
        expect(parseChannelLinkCode(code)).toBe(code);
        expect(parseChannelLinkCode(`  ${code}\n`)).toBe(code);
    });

    it.each([
        ['empty', ''],
        ['too short', 'a'.repeat(42)],
        ['too long', 'a'.repeat(44)],
        ['not base64url', `${'a'.repeat(42)}+`],
        ['two words', `${'a'.repeat(21)} ${'a'.repeat(21)}`],
    ])('refuses %s', (_case, candidate) => {
        expect(parseChannelLinkCode(candidate)).toBeNull();
    });
});

describe('isLinkableTransport', () => {
    it('is a transport that carries conversations and whose provider attests the party', () => {
        expect(isLinkableTransport({ carries: ['conversation'], attestation: ['channel_provider', 'runtime'] })).toBe(true);
    });

    it('is not the Desk, whose caller is a person already', () => {
        expect(isLinkableTransport(WEB_SESSION_DESCRIPTOR)).toBe(false);
    });

    it('is not a transport that only delivers, from which no party sends a code', () => {
        expect(isLinkableTransport({ carries: ['delivery'], attestation: ['channel_provider', 'runtime'] })).toBe(false);
    });
});

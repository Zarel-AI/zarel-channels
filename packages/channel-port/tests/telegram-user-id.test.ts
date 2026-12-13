// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { describe, it, expect } from '@jest/globals';
import {
    TELEGRAM_USER_ID_ADDRESS_NAMESPACE,
    assertNamespaceVectors,
    canonicalizeTelegramUserId,
} from '../src/index';

describe('the telegram-user-id namespace', () => {
    it('its canonicalizer holds its vectors', () => {
        expect(assertNamespaceVectors(TELEGRAM_USER_ID_ADDRESS_NAMESPACE.vectors, (raw) => canonicalizeTelegramUserId(raw) ?? '')).toEqual({ ok: true, failures: [] });
    });

    // Telegram refuses an id with a digit changed, so nothing is folded, and a sign, a separator or a username is not one.
    it.each(['', '0', '-100123', '+123', '012', '1,234', '12.5', '@someone', 'US.123', '1e9', '99999999999999999', '9007199254740993'])(
        '%j is not a user id', (raw) => {
            expect(canonicalizeTelegramUserId(raw)).toBeNull();
        });
});

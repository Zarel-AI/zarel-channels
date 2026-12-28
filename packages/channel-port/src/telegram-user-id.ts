// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The `telegram-user-id` address namespace (`docs/policies/channels.md` §4) — identity math, immutable: a change of
 * the canonical form is a new namespace, never an update of this one.
 *
 * Its address is the numeric user id Telegram sends on every update from a person (`from.id`): a positive integer of at most 52 bits
 * (Telegram documents ids up to 2^52; the namespace admits any positive safe integer, so an id above that is not refused), spelled in decimal. Only a private conversation is a party, and there the id of
 * the conversation equals the user's, so the one number is also where a reply goes. The canonical form is the number as
 * sent, trimmed, with no sign, no leading zero and no separator: Telegram refuses an id with a digit changed.
 */
import type { AddressNamespace } from './namespaces.js';

export const TELEGRAM_USER_ID_NAMESPACE = 'telegram-user-id';

const SHAPE = /^[1-9]\d{0,15}$/;

/** The canonical form of `raw` in the `telegram-user-id` namespace, or null when `raw` is not a Telegram user id. */
export function canonicalizeTelegramUserId(raw: string): string | null {
    const canonical = raw.trim();
    return SHAPE.test(canonical) && Number.isSafeInteger(Number(canonical)) ? canonical : null;
}

export const TELEGRAM_USER_ID_ADDRESS_NAMESPACE: AddressNamespace = {
    namespace: TELEGRAM_USER_ID_NAMESPACE as AddressNamespace['namespace'],
    canonical_form: 'the numeric user id as Telegram sends it, trimmed: a positive decimal integer, no sign, no leading zero',
    vectors: [
        { input: '123456789', canonical: '123456789' },
        { input: '  7000000001\n', canonical: '7000000001' },
        { input: '4503599627370495', canonical: '4503599627370495' },
    ],
};

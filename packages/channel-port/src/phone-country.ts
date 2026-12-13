// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The country a phone number belongs to, which a transport that knows the number reports as its locale hint (the country, never the
 * number). Only the countries whose people read a locale the contract supports are named: any other number is no hint. A calling code
 * several countries share is the one that decides the hint (`+1`: the locale is the same across the North American plan's
 * English-reading countries, and Puerto Rico and the Dominican Republic are told apart by their area codes).
 */
const BY_CALLING_CODE: ReadonlyArray<readonly [string, string]> = [
    ['1787', 'PR'], ['1939', 'PR'], ['1809', 'DO'], ['1829', 'DO'], ['1849', 'DO'], ['1', 'US'],
    ['34', 'ES'], ['44', 'GB'], ['27', 'ZA'], ['61', 'AU'], ['64', 'NZ'], ['353', 'IE'],
    ['52', 'MX'], ['54', 'AR'], ['56', 'CL'], ['57', 'CO'], ['58', 'VE'], ['51', 'PE'], ['53', 'CU'],
    ['591', 'BO'], ['593', 'EC'], ['595', 'PY'], ['598', 'UY'],
    ['502', 'GT'], ['503', 'SV'], ['504', 'HN'], ['505', 'NI'], ['506', 'CR'], ['507', 'PA'],
];

/** The ISO 3166-1 alpha-2 country of an E.164 number (digits, with or without `+`), the longest calling code first, or undefined. */
export function countryOfPhone(phone: string): string | undefined {
    const digits = phone.replace(/^\+/, '');
    if (!/^\d{7,15}$/.test(digits)) return undefined;
    let best: readonly [string, string] | undefined;
    for (const entry of BY_CALLING_CODE) {
        if (digits.startsWith(entry[0]) && (best === undefined || entry[0].length > best[0].length)) best = entry;
    }
    return best?.[1];
}

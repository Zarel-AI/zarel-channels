// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { countryOfPhone } from '../src';

describe('countryOfPhone', () => {
    it.each([
        ['5491123456789', 'AR'], ['+5491123456789', 'AR'], ['34600111222', 'ES'], ['14155550100', 'US'],
        ['17875550100', 'PR'], ['18095550100', 'DO'], ['447911123456', 'GB'], ['59171234567', 'BO'], ['50688881234', 'CR'],
    ])('%s is %s', (phone, country) => {
        expect(countryOfPhone(phone)).toBe(country);
    });

    it('names no country for a number outside the ones it knows, or one that is not a number', () => {
        expect(countryOfPhone('81312345678')).toBeUndefined();
        expect(countryOfPhone('not a number')).toBeUndefined();
        expect(countryOfPhone('123')).toBeUndefined();
    });
});

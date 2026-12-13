// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { jest } from '@jest/globals';
import { stdoutLog } from '../src/edge-log';

describe('QI-005 the channels edge logs a closed vocabulary of tokens', () => {
    it('writes one JSON line of the declared fields whose values are tokens, and nothing a person or a provider sent', () => {
        const write = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
        try {
            stdoutLog('webhook_fault', { channel: 'pizzeria', cause: 'buyer@acme.test', reason: 'x'.repeat(65), status: 503, ...({ body: 'una muzzarella', user: '7000000001' } as object) });
            expect(write).toHaveBeenCalledTimes(1);
            expect(JSON.parse(String(write.mock.calls[0]?.[0]))).toEqual({ event: 'webhook_fault', channel: 'pizzeria', status: 503 });
        } finally { write.mockRestore(); }
    });
});

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { createHash } from 'node:crypto';
import { describe, it, expect } from '@jest/globals';
import { deriveIdempotencyKey, IdempotencyKeySchema } from '../src/idempotency';

describe('deriveIdempotencyKey (FR-C03)', () => {
    it('is a 64-lowercase-hex sha256, deterministic per (channel_name, channel_message_id)', () => {
        const a = deriveIdempotencyKey('mesa-de-ayuda', 'wamid.ABC');
        const b = deriveIdempotencyKey('mesa-de-ayuda', 'wamid.ABC');
        expect(a).toMatch(/^[0-9a-f]{64}$/);
        expect(a).toBe(b);
    });

    it('distinguishes different messages AND different channels', () => {
        const base = deriveIdempotencyKey('mesa-de-ayuda', 'wamid.ABC');
        expect(deriveIdempotencyKey('mesa-de-ayuda', 'wamid.XYZ')).not.toBe(base);
        expect(deriveIdempotencyKey('cobranzas', 'wamid.ABC')).not.toBe(base);
    });

    it('length-prefixing prevents boundary collisions (ab|c ≠ a|bc)', () => {
        // Without the length prefix, ('ab','c') and ('a','bc') would hash the same bytes.
        expect(deriveIdempotencyKey('ab', 'c')).not.toBe(deriveIdempotencyKey('a', 'bc'));
    });

    it('is a plain hash (no secret) — reproducible by any adapter', () => {
        // A concrete vector locks the encoding so a BYO adapter can reproduce it.
        expect(deriveIdempotencyKey('c', 'm')).toBe(
            IdempotencyKeySchema.parse(
                createHash('sha256')
                    .update(Buffer.concat([
                        Buffer.from([0, 0, 0, 1]), Buffer.from('c'),
                        Buffer.from([0, 0, 0, 1]), Buffer.from('m'),
                    ]))
                    .digest('hex'),
            ),
        );
    });
});

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * Ingress idempotency key (ADR-0133 §B.4, FR-C03).
 *
 * `idempotency_key = sha256(len(channel) ‖ channel ‖ len(channel_message_id) ‖
 * channel_message_id)` — the SAME length-prefixed injectivity discipline as party_ref
 * (B.3), but a plain sha256 (NOT an HMAC): the key is a public dedupe token, not a
 * keyed pseudonym, and must be reproducible by any adapter without a secret.
 *
 * Enforced unique per (tenant, channel) at the ingress seam so a redelivered channel
 * message (a re-fired WhatsApp `wamid`) never creates a second turn. Channels with no
 * provider message id (CLI, voice) mint a per-submission UUID as the `channelMessageId`
 * — there the key dedupes only adapter retries, which is all such channels can promise.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { lengthPrefixed } from './party-ref.js';

export const IDEMPOTENCY_KEY_PATTERN = /^[0-9a-f]{64}$/;

/**
 * What a caller is told when the key is not that shape.
 *
 * EXPORTED BECAUSE AN ASSERTION QUOTES IT — `conversation-send-body.test.ts` imports this rather
 * than copying the sentence, so the message and the test that holds it are one string. The first
 * revision exported it with the reason "so a seam can quote it" and nothing did, which is a
 * speculative export on a published package's surface.
 */
export const IDEMPOTENCY_KEY_MESSAGE = 'an idempotency key must be 64 lowercase hex characters';

/**
 * THE RULE CARRIES ITS OWN SENTENCE.
 *
 * Unmessaged, this answered Zod's `Invalid string: must match pattern /^[0-9a-f]{64}$/`, so the
 * one seam that parses a caller-supplied key (`POST /runtime/conversation/send`) had a choice
 * between the authority's SCHEMA and a legible refusal, and took the refusal by rebuilding the
 * rule locally out of the exported pattern. That left the document bound to this schema and the
 * seam bound only to the constant — a chain with a link held by convention. The message lives
 * where the rule lives, so the seam can parse with the authority itself.
 */
export const IdempotencyKeySchema = z
    .string(IDEMPOTENCY_KEY_MESSAGE)
    .regex(IDEMPOTENCY_KEY_PATTERN, IDEMPOTENCY_KEY_MESSAGE)
    .brand<'IdempotencyKey'>();
export type IdempotencyKey = z.infer<typeof IdempotencyKeySchema>;

export function deriveIdempotencyKey(channel_name: string, channelMessageId: string): IdempotencyKey {
    const digest = createHash('sha256')
        .update(Buffer.concat([lengthPrefixed(channel_name), lengthPrefixed(channelMessageId)]))
        .digest('hex');
    return IdempotencyKeySchema.parse(digest);
}

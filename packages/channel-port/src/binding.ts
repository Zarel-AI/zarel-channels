// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * Channel-identity binding vocabulary (ADR-0133 §B.5 / FR-B05).
 *
 * The platform-composed entity that links a channel party `(channel, party_ref)` to a
 * named tenant `user_name`, and its single unique key field `binding_key =
 * "<channel>:<party_ref>"`. These are channel MECHANISM constants (the same for every
 * tenant), sourced from here — not hardcoded in runtime-plane source — so the runtime
 * stays domain-agnostic (ADR-0001 §6): the binding-resolution reader receives the entity
 * + field names as parameters, wired from these constants at the composition root.
 */

export const CHANNEL_BINDING_ENTITY = 'channel_identities';
export const CHANNEL_BINDING_KEY_FIELD = 'binding_key';

/**
 * The verification fields (authorization §3b). Here for the reason the two above are:
 * the capability bundle DECLARES them and the runtime's verification endpoint WRITES
 * them, so a literal in either place would be a second source that can drift — and the
 * runtime plane may not spell channel vocabulary at all.
 *
 * `CHANNEL_BINDING_STATUS_FIELD` is the AUTHORITATIVE elevation signal: resolution
 * elevates a binding only when it reads `VERIFIED`. The other two are audit metadata,
 * plain and forgeable, which is why nothing keys on them.
 */
export const CHANNEL_BINDING_STATUS_FIELD = 'verification_status';
export const CHANNEL_BINDING_VERIFIED_AT_FIELD = 'verified_at';
export const CHANNEL_BINDING_METHOD_FIELD = 'verification_method';
export const CHANNEL_BINDING_UNVERIFIED = 'unverified';
export const CHANNEL_BINDING_VERIFIED = 'verified';

/** Build the unique `binding_key` for a `(channel, party_ref)` pair. */
export function channelBindingKey(channel_name: string, partyRef: string): string {
    return `${channel_name}:${partyRef}`;
}

/**
 * What a binding READER resolves a party through, as one object: the entity, its unique key and the builder of it, and the
 * status field and value the verify route writes. Every binary that reads a binding (runtime-api, and the task-worker for a
 * reaction's message) takes it from here, so the writer and the readers cannot name different fields.
 */
export const CHANNEL_BINDING_VOCABULARY = Object.freeze({
    entity: CHANNEL_BINDING_ENTITY,
    keyField: CHANNEL_BINDING_KEY_FIELD,
    buildKey: channelBindingKey,
    statusField: CHANNEL_BINDING_STATUS_FIELD,
    verifiedValue: CHANNEL_BINDING_VERIFIED,
});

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

import { z } from 'zod';
import type { TransportDescriptor } from './descriptor.js';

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

/** The fields naming who a binding binds: the channel, the party on it, and the person (`user_name`, immutable once set). */
export const CHANNEL_BINDING_CHANNEL_FIELD = 'channel';
export const CHANNEL_BINDING_PARTY_FIELD = 'party_ref';
export const CHANNEL_BINDING_USER_FIELD = 'user_name';

/**
 * A person's self-proven link (channels §7): the person, signed in, is handed a one-time code, and the channel
 * account they send it from is bound to them, verified at birth. `CHANNEL_LINK_ROLE` is the channels capability's own
 * role, held by no one: the one door that spent the code assumes it to write the binding, on the grants the capability
 * declares on its entity. `CHANNEL_BINDING_LINK_METHOD` is the `verification_method` such a binding records.
 */
export const CHANNEL_LINK_ROLE = 'channel_links';
/**
 * The role a tenant's verification of a binding is written as (ADR-0157): the channels capability's own, held by no
 * one. The verification door decides `verify` on `channels/bindings` by the caller's roles, then assumes this role to
 * write the three verification fields, on the one `update` grant the capability declares for it. So the authority to
 * verify needs no `update` on the binding entity, and reaches no other field of it.
 */
export const CHANNEL_VERIFICATION_ROLE = 'channel_verifications';
export const CHANNEL_BINDING_LINK_METHOD = 'link_code';

/** A link code: 32 random bytes in base64url, which a Telegram `/start` payload (at most 64 characters of `[A-Za-z0-9_-]`) carries whole. */
const CHANNEL_LINK_CODE = /^[A-Za-z0-9_-]{43}$/;

/** A link code, as a body carries it: the one shape `parseChannelLinkCode` and every seam that takes a code hold it to. */
export const ChannelLinkCodeSchema = z.string().regex(CHANNEL_LINK_CODE, 'code must be a link code');

/** The link code a party's message carries, once its adapter has found where its provider puts it, or `null` when it is no code. */
export function parseChannelLinkCode(candidate: string): string | null {
    const code = candidate.trim();
    return CHANNEL_LINK_CODE.test(code) ? code : null;
}

/**
 * Whether a party on a channel of this transport can link its account to a person: the transport carries conversations,
 * so the party can send a code, and its provider attests the party that sent it. A built-in surface (the Desk) attests
 * no party of a provider's: its caller is a person already, with nothing to link.
 */
export function isLinkableTransport(descriptor: Pick<TransportDescriptor, 'carries' | 'attestation'>): boolean {
    return descriptor.carries.includes('conversation') && descriptor.attestation.includes('channel_provider');
}

/** Build the unique `binding_key` for a `(channel, party_ref)` pair. */
export function channelBindingKey(channel_name: string, partyRef: string): string {
    return `${channel_name}:${partyRef}`;
}

/**
 * What a binding READER resolves a party through, as one object: the entity, its unique key and the builder of it, the
 * status field and value the verify route writes, and the two audit fields a person's list of their links shows. Every binary that reads a binding (runtime-api, and the task-worker for a
 * reaction's message) takes it from here, so the writer and the readers cannot name different fields.
 */
export const CHANNEL_BINDING_VOCABULARY = Object.freeze({
    entity: CHANNEL_BINDING_ENTITY,
    keyField: CHANNEL_BINDING_KEY_FIELD,
    buildKey: channelBindingKey,
    statusField: CHANNEL_BINDING_STATUS_FIELD,
    verifiedValue: CHANNEL_BINDING_VERIFIED,
    verifiedAtField: CHANNEL_BINDING_VERIFIED_AT_FIELD,
    methodField: CHANNEL_BINDING_METHOD_FIELD,
});

/**
 * What the link door writes a self-proven binding through, and what a person's list of their own links reads:
 * the reader's vocabulary, the fields naming who is bound, the verification fields, and the role and method of a link.
 */
/**
 * The database's index that holds one live binding per `binding_key` (`docker/schema/0009-runtime-records.sql`): a
 * contributed entity's fields are no rows the database's unique claims are built from, so the mechanism's own invariant
 * is a rule of its own there, and a write it refuses is read by this name.
 */
export const CHANNEL_BINDING_KEY_INDEX = 'uq_records_live_channel_binding_key';

export const CHANNEL_LINK_VOCABULARY = Object.freeze({
    ...CHANNEL_BINDING_VOCABULARY,
    keyIndex: CHANNEL_BINDING_KEY_INDEX,
    channelField: CHANNEL_BINDING_CHANNEL_FIELD,
    partyField: CHANNEL_BINDING_PARTY_FIELD,
    userField: CHANNEL_BINDING_USER_FIELD,
    linkMethod: CHANNEL_BINDING_LINK_METHOD,
    linkRole: CHANNEL_LINK_ROLE,
});

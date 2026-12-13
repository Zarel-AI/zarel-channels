// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * Strong-identity (principal-direct) channel vocabulary (ADR-0133 §B.4 / FR-B04).
 *
 * The CLI and API channels are two consumers of ONE transport (`principal-direct`,
 * research R2.1), whose address namespace is `zarel-principal` — the authenticated
 * principal's `user_name`, canonicalized VERBATIM.
 * Because both channels share the namespace, one principal derives ONE `party_ref`
 * across the CLI AND the API — one human = one pseudonym.
 *
 * These are channel MECHANISM constants (identical for every tenant), sourced from
 * here — never hardcoded in runtime-plane source — so the runtime stays
 * domain-agnostic (ADR-0001 §6, `lint-domain-agnostic-runtime`): the runtime-side
 * identity pseudonymizer (R7) receives the namespace id + the identity-channel set
 * as parameters, wired from these constants at the composition root (the same
 * pattern T031 used for `CHANNEL_BINDING_ENTITY`).
 */

/** The identity address-namespace shared by the CLI and API channels (address = `user_name`). */
export const ZAREL_PRINCIPAL_NAMESPACE = 'zarel-principal';

/** Platform default channel ids surfaced by the one `principal-direct` transport. */
export const CLI_CHANNEL = 'cli';
export const API_CHANNEL = 'api';

/**
 * The strong-identity channel set. A turn on one of these channels carries a real
 * authenticated principal (a runtime-class token, NOT an edge party token), so its
 * `party_ref` is derived RUNTIME-SIDE from the per-tenant `k_identity` (R7) — it
 * never traverses the edge pseudonymizer.
 */
export const PRINCIPAL_DIRECT_CHANNELS: ReadonlySet<string> = new Set([CLI_CHANNEL, API_CHANNEL]);

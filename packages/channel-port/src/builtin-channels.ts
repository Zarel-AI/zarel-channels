// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * Built-in channel → transport resolution (ADR-0133 D2, edge-custody increment).
 *
 * A built-in surface (`desk`, `cli`, `api`) is runtime-intrinsic VOCABULARY: its
 * transport is implied by the channel name, so authoring never states it. This map is
 * the single code-vocabulary source for that implication — the persistence seams
 * (contract-service importer + seed reader) consult it to (a) allow an absent transport
 * for a built-in, (b) keep rejecting an absent transport for a non-built-in (adapters
 * MUST declare theirs — fail-closed), and (c) reject a built-in that declares a
 * transport diverging from its implied one. Their physics live HERE, never in a
 * per-tenant registry row (the duality ADR-0133 D2 removes).
 *
 * *Corrected 2026-08-03*: this said built-in channels "persist a NULL transport". They
 * do not, and could not — `contract."channels".transport` is `VARCHAR(64) NOT NULL` and
 * `ChannelDeclarationInput.transport` is required. The seam RESOLVES the implied
 * transport and stores it, which is what the channel repository's own docstring says.
 * Authoring stays optional for a built-in; only the persisted value was misdescribed.
 *
 * Sourced here (not hardcoded in runtime-plane source) so the runtime stays
 * domain-agnostic (ADR-0001 §6): runtime packages IMPORT this vocabulary, mirroring the
 * `principal.ts` / `browser-session.ts` / `binding.ts` constant pattern.
 */

import { DESK_CHANNEL } from './browser-session.js';
import { API_CHANNEL, CLI_CHANNEL } from './principal.js';

/** The transport a runtime-intrinsic (inline) built-in surface delivers on. */
export const WEB_SESSION_TRANSPORT = 'web-session';
export const PRINCIPAL_DIRECT_TRANSPORT = 'principal-direct';

export interface BuiltinChannel {
    /** The transport implied by the built-in channel name (persisted null; physics here). */
    readonly transport: string;
}

const BUILTIN_CHANNELS: ReadonlyMap<string, BuiltinChannel> = new Map([
    [DESK_CHANNEL, { transport: WEB_SESSION_TRANSPORT }],
    [CLI_CHANNEL, { transport: PRINCIPAL_DIRECT_TRANSPORT }],
    [API_CHANNEL, { transport: PRINCIPAL_DIRECT_TRANSPORT }],
]);

/** Resolve a built-in surface by channel name, or `undefined` if it is not built-in. */
export function resolveBuiltinChannel(name: string): BuiltinChannel | undefined {
    return BUILTIN_CHANNELS.get(name);
}

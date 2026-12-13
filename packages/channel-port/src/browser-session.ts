// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * Desk (browser-session) channel vocabulary (ADR-0133 §B.2/§B.3, R7/R13).
 *
 * The Desk is the platform's anonymous browser surface — channel id `desk`, transport
 * `web-session`, address-namespace `browser-session`. A browser-session address is the
 * gateway-minted anonymous session UUID, which is self-minted and carries NO PII, so
 * its canonical form is the UUID VERBATIM.
 *
 * These are channel MECHANISM constants (identical for every tenant), sourced from here
 * — never hardcoded in the runtime/edge plane's logic — so the edge-custody
 * pseudonymizer receives the namespace id + canonicalizer as parameters (ADR-0001 §6),
 * mirroring the `principal.ts` (identity) + `binding.ts` (binding) vocab pattern.
 */

/** The Desk's anonymous browser address-namespace (address = the session UUID). */
export const BROWSER_SESSION_NAMESPACE = 'browser-session';

/** The platform default Desk channel id (transport `web-session`). */
export const DESK_CHANNEL = 'desk';

/**
 * Canonicalize a browser-session address. It is a self-minted anonymous UUID with no
 * PII and no presentation formatting, so the canonical form is the value verbatim (the
 * `browser-session` namespace's canonicalization is the identity — its registry vectors
 * assert `input === canonical`). Kept as an explicit function so it can be vector-checked
 * with `assertNamespaceVectors` exactly like every other namespace's canonicalizer.
 */
export function canonicalizeBrowserSession(sessionId: string): string {
    return sessionId;
}

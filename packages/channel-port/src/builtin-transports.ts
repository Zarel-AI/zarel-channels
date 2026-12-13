// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * Built-in transport descriptors (ADR-0133 D2, delete-seed) — the code-vocabulary
 * counterpart of the descriptor an adapter package ships. The runtime-intrinsic
 * surfaces (`web-session`, `principal-direct`) are INLINE: assistant turns leave on
 * the synchronous response / SSE path, never through the directive outbox.
 *
 * Their physics are platform CONSTANTS, so they live HERE, not in a per-tenant
 * registry row — the duality ADR-0133 D2 removes. The unified `resolveTransport`
 * (built-in ∪ adapter) is assembled at the composition root: these built-ins plus the
 * `TransportDescriptor`s the enabled adapter packages export. The RUNTIME never holds
 * an adapter descriptor — it derives egress from `isInlineTransport` alone (built-in ⇒
 * inline; anything else is a write-validated adapter ⇒ directive).
 */

import { BROWSER_SESSION_NAMESPACE } from './browser-session.js';
import { ZAREL_PRINCIPAL_NAMESPACE } from './principal.js';
import { WEB_SESSION_TRANSPORT, PRINCIPAL_DIRECT_TRANSPORT } from './builtin-channels.js';
import { TransportDescriptorSchema, type TransportDescriptor } from './descriptor.js';

/** web-session — the platform's synchronous anonymous browser surface (the Desk). */
export const WEB_SESSION_DESCRIPTOR: TransportDescriptor = TransportDescriptorSchema.parse({
    transport: WEB_SESSION_TRANSPORT,
    namespace: BROWSER_SESSION_NAMESPACE,
    delivery_constraint_class: 'none',
    initiation: { kind: 'any' },
    reachable_by: [],
    template_fields: [],
    attestation: ['runtime'],
    message_id_shape: 'opaque',
    egress_mode: 'inline',
    default_audience: 'human',
    carries: ['conversation'],
    version: 1,
});

/** principal-direct — the strong-identity synchronous surface shared by CLI + API. */
export const PRINCIPAL_DIRECT_DESCRIPTOR: TransportDescriptor = TransportDescriptorSchema.parse({
    transport: PRINCIPAL_DIRECT_TRANSPORT,
    namespace: ZAREL_PRINCIPAL_NAMESPACE,
    delivery_constraint_class: 'none',
    initiation: { kind: 'any' },
    reachable_by: [],
    template_fields: [],
    attestation: ['runtime'],
    message_id_shape: 'opaque',
    egress_mode: 'inline',
    default_audience: 'machine',
    carries: ['conversation'],
    version: 1,
});

const BUILTIN_TRANSPORTS: ReadonlyMap<string, TransportDescriptor> = new Map([
    [WEB_SESSION_TRANSPORT, WEB_SESSION_DESCRIPTOR],
    [PRINCIPAL_DIRECT_TRANSPORT, PRINCIPAL_DIRECT_DESCRIPTOR],
]);

/** Resolve a built-in transport descriptor by name, or `undefined` if it is not built-in. */
export function resolveBuiltinTransport(name: string): TransportDescriptor | undefined {
    return BUILTIN_TRANSPORTS.get(name);
}

/**
 * A transport delivers INLINE (sync/SSE, no directive outbox) iff it is a built-in
 * surface transport; adapter transports are `directive` (ADR-0133 D2). The runtime
 * derives egress from THIS predicate alone — it never holds an adapter descriptor.
 */
export function isInlineTransport(name: string): boolean {
    return resolveBuiltinTransport(name)?.egress_mode === 'inline';
}

/**
 * Whether an installed transport DELIVERS a recovery method kind (ADR-0148 D6) — the question a
 * kind, unlike a channel, is asked by: a channel names its transport, a kind names none. Assembled
 * at the composition root from the same installed set as the resolver below.
 */
export function createDeliveryKindResolver(
    adapterDescriptors: ReadonlyArray<TransportDescriptor> = [],
): (kind: string) => boolean {
    const kinds = new Set(adapterDescriptors.filter((d) => d.carries.includes('delivery')).map((d) => String(d.delivery_kind)));
    return (kind) => kinds.has(kind);
}

/**
 * The unified transport resolver (ADR-0133 D2): the built-in descriptors ∪ the
 * descriptors the ENABLED adapter packages ship. Assembled + injected at the
 * composition root, replacing the per-tenant transports registry — the write seam
 * validates a declared `transport` against this, fail-closed. The runtime plane never
 * imports an adapter package: only the composition roots that resolve adapter physics
 * pass their descriptors here.
 */
export function createTransportResolver(
    adapterDescriptors: ReadonlyArray<TransportDescriptor> = [],
): (name: string) => TransportDescriptor | undefined {
    const adapters = new Map(adapterDescriptors.map((d) => [String(d.transport), d]));
    return (name) => resolveBuiltinTransport(name) ?? adapters.get(name);
}

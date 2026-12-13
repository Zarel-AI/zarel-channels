// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * An address in its namespace's canonical form, asked by the namespace's id (`docs/policies/channels.md` §4). A caller that knows a
 * transport only through its descriptor — custody keying a party, whatever transport the party came by — asks here and names no
 * vendor. A namespace with no entry is one no address is held in by key: the browser session is minted by custody from a session
 * id it generates, never from an address a person sends.
 *
 * Each canonicalizer is held to its namespace's own vectors (QI-001) when this module loads, so a canonical form that drifted from
 * the declaration would fragment one person into several refs — it stops the process that would key them, rather than keying them.
 */
import { canonicalizeEmail, EMAIL_ADDRESS_NAMESPACE } from './email.js';
import { assertNamespaceVectors, type AddressNamespace } from './namespaces.js';
import { canonicalizeTelegramUserId, TELEGRAM_USER_ID_ADDRESS_NAMESPACE } from './telegram-user-id.js';
import { canonicalizeWhatsAppUserId, WHATSAPP_USER_ID_ADDRESS_NAMESPACE } from './whatsapp-user-id.js';

type Canonicalizer = (raw: string) => string | null;

const DECLARED: ReadonlyArray<readonly [AddressNamespace, Canonicalizer]> = [
    [EMAIL_ADDRESS_NAMESPACE, canonicalizeEmail],
    [WHATSAPP_USER_ID_ADDRESS_NAMESPACE, canonicalizeWhatsAppUserId],
    [TELEGRAM_USER_ID_ADDRESS_NAMESPACE, canonicalizeTelegramUserId],
];

const CANONICALIZERS: ReadonlyMap<string, Canonicalizer> = new Map(DECLARED.map(([declaration, canonicalize]) => {
    const held = assertNamespaceVectors(declaration.vectors, (raw) => canonicalize(raw) ?? '');
    if (!held.ok) throw new Error(`the canonical form of the '${declaration.namespace}' namespace drifted from its vectors`);
    return [declaration.namespace, canonicalize];
}));

/** The canonical form of `raw` in `namespace`, null when it is not an address of it, and `undefined` when no address is held under the namespace by key. */
export function canonicalizeAddress(namespace: string, raw: string): string | null | undefined {
    const canonicalize = CANONICALIZERS.get(namespace);
    return canonicalize === undefined ? undefined : canonicalize(raw);
}

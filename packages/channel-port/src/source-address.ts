// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The source of an anonymous request: the network address it came from, as a keyed pseudonym.
 *
 * A party a person can open again at will (a browser session is one cookie away from the next) is no
 * bound on what one visitor does, so the edge that mints the party's token also says where the
 * visitor came from. It says it as it says who the party is: a ref under the tenant's key
 * (`derivePartyRef`, in a namespace of its own), so the runtime compares sources and never holds an
 * address.
 */

import { isIP } from 'node:net';
import { derivePartyRef, type PartyRef } from './party-ref.js';

/** The address-namespace of a source: a network address, never a party's own. */
export const SOURCE_ADDRESS_NAMESPACE = 'source-address';

/** How many 16-bit groups of an IPv6 address name the subscriber: a `/64`, inside which one host picks any address. */
const IPV6_NETWORK_GROUPS = 4;

/**
 * The canonical form of a source address, or `null` when `raw` is no IP address.
 *
 * An IPv4 address is itself, also when it arrives mapped into IPv6 (`::ffff:203.0.113.9`, what a
 * dual-stack socket reports). An IPv6 address is its `/64`: one host holds the whole of it and can
 * send each request from another address, so a finer source is one the visitor renews at will.
 */
export function canonicalizeSourceAddress(raw: string): string | null {
    const [address = ''] = raw.trim().split('%', 1);
    if (isIP(address) === 4) return address;
    if (isIP(address) !== 6) return null;
    const groups = ipv6Groups(address);
    if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
        return [groups[6], groups[7]].flatMap((group = 0) => [group >> 8, group & 0xff]).join('.');
    }
    return `${groups.slice(0, IPV6_NETWORK_GROUPS).map((group) => group.toString(16)).join(':')}::/64`;
}

/** The source's ref under the tenant's key, or `null` when `raw` is no IP address. */
export function deriveSourceRef(key: Uint8Array, raw: string): PartyRef | null {
    const address = canonicalizeSourceAddress(raw);
    return address === null ? null : derivePartyRef(key, SOURCE_ADDRESS_NAMESPACE, address);
}

/** The eight groups of an address `isIP` already calls IPv6. The URL parser compresses and lower-cases it to one spelling. */
function ipv6Groups(address: string): number[] {
    const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
    const [head = '', tail] = canonical.split('::');
    const parse = (part: string): number[] => (part === '' ? [] : part.split(':').map((group) => Number.parseInt(group, 16)));
    const before = parse(head);
    if (tail === undefined) return before;
    const after = parse(tail);
    return [...before, ...Array<number>(8 - before.length - after.length).fill(0), ...after];
}

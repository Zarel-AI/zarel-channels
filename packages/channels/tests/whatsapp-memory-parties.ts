// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { WHATSAPP_USER_ID_NAMESPACE, derivePartyRef } from '@zarel-ai/channel-port';
import type { PartyLocaleHint } from '../src/duplex-client';
import type { WhatsAppPartyStore } from '../src/infrastructure/whatsapp/whatsapp-adapter';

/**
 * Custody's party semantics for WhatsApp, in memory: it derives the `party_ref` under the tenant's key, a party is keyed by the first ID it wrote
 * from, a later ID is an alias of it, a known party keeps the ID it is reached at, a move happens only from the ID the party is reached at, and the
 * last inbound time never moves back. One map operation per call, so each is as atomic as the port asks a real store to be.
 */
export function memoryParties(kTenant: Uint8Array = new Uint8Array(32).fill(7)): WhatsAppPartyStore & { readonly aliasesOf: (partyRef: string) => readonly string[] } {
    const refOf = (userId: string): string => derivePartyRef(kTenant, WHATSAPP_USER_ID_NAMESPACE, userId);
    const aliases = new Map<string, string>();
    const parties = new Map<string, { userId: string; lastInboundAt: Date | null; localeHint: PartyLocaleHint | null }>();
    const resolve = (userId: string): string => aliases.get(refOf(userId)) ?? refOf(userId);
    return {
        introduce: async (userId): Promise<string> => {
            const partyRef = resolve(userId);
            if (!parties.has(partyRef)) parties.set(partyRef, { userId, lastInboundAt: null, localeHint: null });
            return partyRef;
        },
        moved: async (previousUserId, userId): Promise<void> => {
            const partyRef = resolve(previousUserId);
            const party = parties.get(partyRef);
            if (party === undefined || party.userId !== previousUserId) return;
            party.userId = userId;
            if (!aliases.has(refOf(userId))) aliases.set(refOf(userId), partyRef);
        },
        recordInbound: async (partyRef, at, hint): Promise<void> => {
            const party = parties.get(partyRef);
            if (party === undefined) return;
            if (party.lastInboundAt === null || party.lastInboundAt.getTime() < at.getTime()) party.lastInboundAt = at;
            if (hint !== undefined) party.localeHint = hint;
        },
        reachOf: async (partyRef) => parties.get(partyRef) ?? null,
        aliasesOf: (partyRef) => [...aliases.entries()].filter(([, p]) => p === partyRef).map(([a]) => a),
    };
}

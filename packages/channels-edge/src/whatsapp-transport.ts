// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The WhatsApp Cloud API transport as the channels edge runs it for one channel: the adapter over custody-backed secrets and
 * parties, the Graph client over the egress proxy, and Meta's verification handshake. Nothing here is held: the adapter asks custody for
 * the app secret or the access token at the moment it needs it.
 *
 * Meta has no API to register a webhook: the tenant sets its address and verify token in its own app's console, so `register` only
 * checks that custody can hand the credential over, and the handshake is what proves the address to Meta.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import { WhatsAppAdapter, type PartyLocaleHint, createWhatsAppGraphClient, type WhatsAppGraphClient } from '@zarel-ai/channels';
import type { ChannelTransport, DeliveryVerdict, TransportFactory } from './transport.js';

/** The header Meta signs every delivery in (lower case: how an edge reads headers). */
const SIGNATURE_HEADER = 'x-hub-signature-256';
/** What Meta sends as the challenge: a number. Nothing else is echoed back. */
const CHALLENGE_SHAPE = /^[0-9]{1,32}$/;

/** Constant-time equality of two secrets of any length: both are digested first. */
function same(provided: string, expected: string): boolean {
    return timingSafeEqual(createHash('sha256').update(provided, 'utf8').digest(), createHash('sha256').update(expected, 'utf8').digest());
}

export const whatsapp: TransportFactory = ({ scope, custody, duplex, http, graphBaseUrl, now }) => {
    const adapter = new WhatsAppAdapter({
        channel_name: scope.channel,
        appSecret: async (): Promise<string> => (await custody.webhook(scope)).secret,
        graph: async (): Promise<WhatsAppGraphClient> => {
            const { token, settings } = await custody.sendCredential(scope);
            return createWhatsAppGraphClient({ http, baseUrl: graphBaseUrl, phoneNumberId: settings['phone_number_id'] ?? '', wabaId: settings['waba_id'] ?? '', accessToken: token });
        },
        parties: {
            introduce: async (userId): Promise<string> => await custody.introduce(scope, userId),
            moved: async (previousUserId, userId): Promise<void> => { await custody.moved(scope, previousUserId, userId); },
            recordInbound: async (partyRef, at, hint): Promise<void> => { await custody.recordInbound(scope, partyRef, at, hint); },
            reachOf: async (partyRef): Promise<{ readonly userId: string; readonly lastInboundAt: Date | null; readonly localeHint: PartyLocaleHint | null } | null> => {
                const reach = await custody.reachOf(scope, partyRef);
                return reach === null ? null : { userId: reach.replyTo, lastInboundAt: reach.lastInboundAt, localeHint: reach.localeHint };
            },
        },
        now,
    }, duplex);
    const transport: ChannelTransport = {
        handleWebhook: async (rawBody, headers): Promise<DeliveryVerdict> => {
            const answer = await adapter.handleWebhook(rawBody, headers[SIGNATURE_HEADER]);
            if (answer.accepted) return 'accepted';
            return answer.refusal === 'signature' ? 'forbidden' : 'unreadable';
        },
        // Meta's handshake: it GETs the address with the token the tenant set in its console and expects the challenge back. Anything else is 403.
        verify: async (query) => {
            const challenge = query['hub.challenge'];
            if (query['hub.mode'] !== 'subscribe' || challenge === undefined || !CHALLENGE_SHAPE.test(challenge)) return { status: 403 };
            const provided = query['hub.verify_token'];
            const expected = (await custody.webhook(scope)).settings['verify_token'];
            if (provided === undefined || expected === undefined || !same(provided, expected)) return { status: 403 };
            return { status: 200, body: challenge };
        },
        sender: adapter,
        syncTemplates: async (): Promise<void> => { await adapter.syncTemplates(); },
        register: async (): Promise<'registered' | 'refused' | 'unknown'> => {
            await custody.sendCredential(scope);
            return 'registered';
        },
    };
    return transport;
};

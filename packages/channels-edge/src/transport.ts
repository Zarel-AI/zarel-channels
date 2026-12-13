// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * What the channels edge asks of a transport: admit a delivery, answer a provider's verification GET when it sends one,
 * send a directive's reply, and register the webhook. A transport is built per channel from what custody holds for it and keeps nothing.
 */

import type { ChannelDuplexClient, DirectiveSender } from '@zarel-ai/channels';
import type { EgressHttp } from '@zarel-ai/egress-http';
import type { CustodyClient, EdgeScope } from './custody-client.js';

/** What a delivery is answered, mapped to the status a provider's own retry logic reads. */
export type DeliveryVerdict = 'accepted' | 'forbidden' | 'unreadable';

/** One channel's transport, as the runtime of the edge drives it. */
export interface ChannelTransport {
    /** Admit a delivery: the raw body and its headers (lower case). Throws when custody cannot be asked, so the provider sends it again. */
    handleWebhook(rawBody: string, headers: Readonly<Record<string, string>>): Promise<DeliveryVerdict>;
    /** What sends a directive's reply. */
    readonly sender: DirectiveSender;
    /** Answer the provider's GET at the webhook address (a verification handshake); absent for a transport whose provider sends none. */
    readonly verify?: (query: Readonly<Record<string, string>>) => Promise<{ readonly status: number; readonly body?: string }>;
    /**
     * Bring the provider in line with the contract's templates: submit what it was never asked, read its state of the rest. Absent for a
     * transport that sends no template. The edge runs it at boot and every `templateSyncIntervalMs`; a fault is logged and tried again.
     */
    readonly syncTemplates?: () => Promise<void>;
    /** Point the provider's deliveries at `url`, with the secret custody holds. */
    register(url: string): Promise<'registered' | 'refused' | 'unknown'>;
}

export interface TransportContext {
    readonly scope: EdgeScope;
    readonly custody: Pick<CustodyClient, 'webhook' | 'sendCredential' | 'registration' | 'introduce' | 'recipientOf' | 'moved' | 'recordInbound' | 'reachOf'>;
    /** The Graph API's versioned origin, for the transports that call one. */
    readonly graphBaseUrl: string;
    readonly now: () => Date;
    readonly duplex: ChannelDuplexClient;
    readonly http: EgressHttp;
}

export type TransportFactory = (context: TransportContext) => ChannelTransport;


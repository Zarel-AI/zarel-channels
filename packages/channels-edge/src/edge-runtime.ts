// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The channels edge's composition: what `main` runs. One supervision per `(tenant, channel)` custody holds a credential for,
 * re-read on an interval, and one webhook server for all of them, which finds the channel a delivery is for by its Host (the tenant) and
 * its path (the channel).
 *
 * Per channel: its own credential held in memory only; a ChannelDuplexClient over the SDK, the single governed ingress; the transport
 * the channel was connected for; directive discovery (the stream is liveness, the claimable list is the durable path) that hands each
 * directive to the duplex client's delivery; and the registration of the provider's webhook, retried until the provider takes it.
 *
 * Everything the process reaches is injected: custody, the SDK clients, the transports, the clock, the log. The edge holds no database
 * credential and no key, and reads no environment here — `loadChannelsEdgeConfig` did that once.
 */

import type { Server } from 'node:http';
import { ChannelDuplexClient, type ChannelOpsClient, type PartyTurnClient } from '@zarel-ai/channels';
import { CredentialHolder, DirectiveDiscovery, PairSupervisor, tenantOfHost, webhookDoor, type EdgeCredential, type RunningPair, type StreamHandle } from '@zarel-ai/edge-kit';
import type { EgressHttp } from '@zarel-ai/egress-http';
import type { ChannelClaimableDirective, ChannelsResource } from '@zarel-ai/sdk';
import type { ChannelsEdgeConfig } from './edge-config.js';
import { CustodyRefusedError, type CustodyClient, type EdgeScope } from './custody-client.js';
import { causeOf, type EdgeLog } from './edge-log.js';
import { EDGE_TRANSPORTS } from './edge-transports.js';
import type { ChannelTransport } from './transport.js';

/** What the edge needs of the SDK for one channel, under that channel's own credential. */
export interface ChannelClients {
    /** The channel-credential surface (mint, claimable, fetch, sending, report, subscribe). */
    readonly channels: ChannelsResource;
    /** The duplex client's whole structural SDK surface, over the same credential. */
    readonly ops: ChannelOpsClient;
    /** A party-scoped client from a minted party token. */
    readonly partyClientFor: (partyToken: string) => PartyTurnClient;
}

export interface EdgeRuntimeOptions {
    readonly config: ChannelsEdgeConfig;
    readonly custody: Pick<CustodyClient, 'scopes' | 'edgeCredential' | 'webhook' | 'sendCredential' | 'registration' | 'introduce' | 'recipientOf' | 'moved' | 'recordInbound' | 'reachOf'>;
    readonly http: EgressHttp;
    /** The SDK clients of `tenant`, asking `token()` for the channel's credential before each request. */
    readonly clientsFor: (tenant: string, token: () => Promise<string>) => ChannelClients;
    readonly now: () => Date;
    readonly log: EdgeLog;
}

export interface EdgeRuntime {
    readonly supervisor: PairSupervisor<EdgeScope>;
    readonly server: Server;
}

interface Serving {
    readonly scope: EdgeScope;
    readonly transport: ChannelTransport;
}

/** A credential is renewed by custody 30 days before it ends; asking again a minute early is only for clock skew. */
const RENEW_BEFORE_MS = 60_000;
/** Custody renews a credential and revokes the old one by jti: the edge asks again at least this often. */
const MAX_CREDENTIAL_AGE_MS = 600_000;
/** A delivery is a few KB of JSON; the ceiling is far above any update and far below what could hurt. */
export const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;
const PATH = /^\/channels\/([a-z][a-z0-9-]{0,63})\/webhook$/;

const scopeKey = (scope: Pick<EdgeScope, 'tenant' | 'channel'>): string => `${scope.tenant}/${scope.channel}`;

/** The public address a provider is told to deliver to: the tenant's own host, the channel's own path. */
export const webhookUrlOf = (scope: EdgeScope, tenantHost: string): string => `https://${tenantHost}/channels/${scope.channel}/webhook`;

export function composeEdge(options: EdgeRuntimeOptions & { readonly hostOf: (tenant: string) => string }): EdgeRuntime {
    const { config, custody, log, now } = options;
    const serving = new Map<string, Serving>();

    const startChannel = (scope: EdgeScope): RunningPair => {
        const factory = EDGE_TRANSPORTS.get(scope.transport);
        if (factory === undefined) throw new Error('no installed transport of this edge carries the channel');
        const holder = new CredentialHolder({ read: async (): Promise<EdgeCredential> => await custody.edgeCredential(scope.tenant, scope.channel), now, renewBeforeMs: RENEW_BEFORE_MS, maxAgeMs: MAX_CREDENTIAL_AGE_MS });
        const clients = options.clientsFor(scope.tenant, () => holder.ensure());
        const duplex = new ChannelDuplexClient({ channelClient: clients.ops, partyClientFor: clients.partyClientFor });
        const transport = factory({ scope, custody, duplex, http: options.http, graphBaseUrl: config.graphBaseUrl, now });

        // A directive is delivered once at a time here: the claim is a lease, and a second fetch under one answers 409.
        const inFlight = new Set<string>();
        const discovery = new DirectiveDiscovery<ChannelClaimableDirective>({
            source: {
                list: async (): Promise<{ directives: ChannelClaimableDirective[] }> => await clients.channels.claimable(),
                stream: (onDirective, streamOptions): StreamHandle => clients.channels.subscribe(() => { onDirective(); }, streamOptions),
            },
            onDirectives: async (directives): Promise<void> => {
                await Promise.all(directives.filter((d) => !inFlight.has(d.id)).map(async (d) => {
                    inFlight.add(d.id);
                    try {
                        await duplex.deliver(d.id, transport.sender);
                    } catch (error) {
                        log('delivery_fault', { channel: scope.channel, directive: d.id, cause: causeOf(error) });
                    } finally {
                        inFlight.delete(d.id);
                    }
                }));
            },
            onFault: (at, error): void => log('discovery_fault', { channel: scope.channel, at, cause: causeOf(error) }),
            listIntervalMs: config.listIntervalMs,
            reopenDelayMs: config.reopenDelayMs,
        });

        // The provider takes the webhook address before it sends anything; one that did not is asked again, until it does or the channel goes.
        let stopped = false;
        let retry: ReturnType<typeof setTimeout> | undefined;
        const register = async (): Promise<void> => {
            if (stopped) return;
            let outcome: 'registered' | 'refused' | 'unknown' | 'fault' = 'fault';
            try {
                outcome = await transport.register(webhookUrlOf(scope, options.hostOf(scope.tenant)));
            } catch (error) {
                log('registration_fault', { channel: scope.channel, cause: error instanceof CustodyRefusedError ? error.refusal : causeOf(error) });
            }
            if (outcome === 'registered') { log('registered', { channel: scope.channel }); return; }
            if (outcome !== 'fault') log('registration_fault', { channel: scope.channel, reason: outcome });
            if (!stopped) retry = setTimeout(() => { void register(); }, config.scopesIntervalMs);
        };

        // A transport that sends provider-approved templates keeps the provider's copy in line with the contract: at boot, and again on an
        // interval, which also finds a state the provider's webhook never delivered. A pass that faults is logged and tried again.
        let templateSync: ReturnType<typeof setInterval> | undefined;
        if (transport.syncTemplates !== undefined) {
            const sync = transport.syncTemplates;
            const pass = async (): Promise<void> => {
                if (stopped) return;
                try {
                    await sync();
                } catch (error) {
                    log('template_sync_fault', { channel: scope.channel, cause: error instanceof CustodyRefusedError ? error.refusal : causeOf(error) });
                }
            };
            void pass();
            templateSync = setInterval(() => { void pass(); }, config.templateSyncIntervalMs);
        }

        serving.set(scopeKey(scope), { scope, transport });
        discovery.start();
        void register();
        return {
            stop: (): void => {
                stopped = true;
                if (retry !== undefined) clearTimeout(retry);
                if (templateSync !== undefined) clearInterval(templateSync);
                discovery.stop();
                serving.delete(scopeKey(scope));
            },
        };
    };

    const supervisor = new PairSupervisor<EdgeScope>({
        scopes: async (): Promise<readonly EdgeScope[]> => await custody.scopes(),
        // A credential written again (a replaced token) is a new pair: the old one stops and the new one registers its webhook with the new secret.
        keyOf: (scope): string => `${scopeKey(scope)}@${scope.version}`,
        start: startChannel,
        onFault: (at, error): void => log('discovery_fault', { at: `channels_${at}`, cause: causeOf(error) }),
        intervalMs: config.scopesIntervalMs,
    });

    const server = webhookDoor({
        path: PATH,
        maxBodyBytes: MAX_WEBHOOK_BODY_BYTES,
        // A provider that verifies the address with a GET (Meta) is answered by its transport; one that sends none is refused as ever.
        handleGet: async (request) => {
            const tenant = tenantOfHost(request.host, config.baseDomain);
            const channel = tenant === undefined ? undefined : serving.get(scopeKey({ tenant, channel: request.name }));
            if (channel === undefined) return { status: 404 };
            if (channel.transport.verify === undefined) return { status: 405 };
            try {
                const answer = await channel.transport.verify(request.query);
                if (answer.status === 200) log('webhook_verified', { channel: request.name });
                else log('webhook_refused', { channel: request.name, status: answer.status });
                return answer;
            } catch (error) {
                log('webhook_fault', { channel: request.name, cause: error instanceof CustodyRefusedError ? error.refusal : causeOf(error) });
                return { status: 503 };
            }
        },
        handle: async (request): Promise<number> => {
            const tenant = tenantOfHost(request.host, config.baseDomain);
            const channel = tenant === undefined ? undefined : serving.get(scopeKey({ tenant, channel: request.name }));
            if (channel === undefined) return 404;
            try {
                const verdict = await channel.transport.handleWebhook(Buffer.from(request.raw_body).toString('utf8'), request.headers);
                if (verdict === 'accepted') { log('webhook_taken', { channel: request.name }); return 200; }
                log('webhook_refused', { channel: request.name, reason: verdict });
                return verdict === 'forbidden' ? 401 : 400;
            } catch (error) {
                // Custody or the runtime did not answer: nothing was admitted, and the provider sends it again.
                log('webhook_fault', { channel: request.name, cause: error instanceof CustodyRefusedError ? error.refusal : causeOf(error) });
                return 503;
            }
        },
    });

    return { supervisor, server };
}

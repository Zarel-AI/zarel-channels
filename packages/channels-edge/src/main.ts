// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The channels edge process: reads its configuration, composes the edge and runs until told to stop. It is DB-less: custody,
 * the egress proxy and each tenant's runtime-api are the only things it reaches.
 *
 * `http` is what calls the provider: the production entry hands none and the edge reaches the provider through the egress proxy; the dev
 * composition (`dev/bin.ts`, outside `src/`) hands the in-process fake Bot API, as the payments edge's is handed the fake provider.
 */

import type { PartyTurnClient } from '@zarel-ai/channels';
import { hostPinnedStreamingFetch } from '@zarel-ai/edge-kit';
import { egressHttp, type EgressHttp } from '@zarel-ai/egress-http';
import { tenantHostBesidePlatform, Zarel } from '@zarel-ai/sdk';
import { CustodyClient } from './custody-client.js';
import { loadChannelsEdgeConfig } from './edge-config.js';
import { composeEdge } from './edge-runtime.js';
import { stdoutLog } from './edge-log.js';

export async function main(env: Readonly<Record<string, string | undefined>> = process.env, http?: EgressHttp): Promise<void> {
    const config = loadChannelsEdgeConfig(env);
    const hostOf = (tenant: string): string => tenantHostBesidePlatform(`platform.${config.baseDomain}`, tenant) ?? '';
    const clientFor = (tenant: string, token: string | (() => Promise<string>)): Zarel => new Zarel({
        runtimeBaseUrl: config.runtimeOrigin,
        runtimeToken: token,
        fetch: hostPinnedStreamingFetch(hostOf(tenant)),
    });
    const edge = composeEdge({
        config,
        custody: new CustodyClient({ baseUrl: config.custodyUrl, secret: config.custodySecret, timeoutMs: config.custodyTimeoutMs }),
        http: http ?? egressHttp({ proxyUrl: config.proxyUrl, timeoutMs: config.providerTimeoutMs, maxBodyBytes: config.providerMaxBodyBytes }),
        clientsFor: (tenant, token) => {
            const zarel = clientFor(tenant, token);
            return { channels: zarel.runtime.channels, ops: zarel, partyClientFor: (partyToken): PartyTurnClient => clientFor(tenant, partyToken) };
        },
        hostOf,
        now: () => new Date(),
        log: stdoutLog,
    });

    await new Promise<void>((resolve, reject) => {
        edge.server.once('error', reject);
        edge.server.listen(config.webhookPort, resolve);
    });
    edge.supervisor.start();
    stdoutLog('edge_started');

    const stop = (): void => {
        edge.supervisor.stop();
        edge.server.close(() => process.exit(0));
        edge.server.closeAllConnections();
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
}

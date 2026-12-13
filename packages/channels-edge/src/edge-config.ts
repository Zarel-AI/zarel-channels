// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The channels edge's configuration, read once from the environment at boot. The process is DB-less, so everything it needs
 * is here: custody's address and its own secret, the egress proxy, where a tenant's runtime-api is, and the domain the tenants' hosts
 * live under. A value that is missing or malformed aborts the boot naming the VARIABLE, never its value.
 */

import { EdgeConfigError, baseDomainOf, httpOrigin, integer, originOf, required, type EdgeEnv } from '@zarel-ai/edge-kit';
import { parseProxyUrl } from '@zarel-ai/egress-http';

export interface ChannelsEdgeConfig {
    readonly custodyUrl: string;
    readonly custodySecret: string;
    readonly proxyUrl: string;
    /** runtime-api's internal origin on the shard network; each tenant's host rides as the `Host` header. */
    readonly runtimeOrigin: string;
    /** The domain a tenant's host is a label of: `acme.zarel.local` is tenant `acme` under `zarel.local`. */
    readonly baseDomain: string;
    /** The Graph API's versioned origin the WhatsApp transport calls (`https://graph.facebook.com/v23.0`); a drive points it at a stand-in. */
    readonly graphBaseUrl: string;
    readonly webhookPort: number;
    readonly scopesIntervalMs: number;
    readonly listIntervalMs: number;
    /** How often a transport that sends provider-approved templates is brought in line with the contract's (submit what is new, read each state again). */
    readonly templateSyncIntervalMs: number;
    readonly reopenDelayMs: number;
    readonly custodyTimeoutMs: number;
    readonly providerTimeoutMs: number;
    readonly providerMaxBodyBytes: number;
}

/** The port the webhook server listens on unless told: the one nginx, the compose services and the shard's task name. */
export const DEFAULT_WEBHOOK_PORT = 3022;

/** Where Meta's Graph API lives unless told. */
export const DEFAULT_GRAPH_BASE_URL = 'https://graph.facebook.com/v23.0';

/** An http(s) URL with a path and nothing hidden in it: no credentials, query or fragment. */
function graphBaseUrlOf(env: EdgeEnv): string {
    const value = env['CHANNELS_EDGE_GRAPH_BASE_URL'] ?? DEFAULT_GRAPH_BASE_URL;
    // `URL.search` and `.hash` are '' for a bare trailing `?` or `#`, which would still end up in the middle of every send's path.
    if (/[?#]/.test(value)) throw new EdgeConfigError('CHANNELS_EDGE_GRAPH_BASE_URL', 'not_an_http_origin');
    let url: URL;
    try { url = new URL(value); } catch { throw new EdgeConfigError('CHANNELS_EDGE_GRAPH_BASE_URL', 'not_a_url'); }
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
        throw new EdgeConfigError('CHANNELS_EDGE_GRAPH_BASE_URL', 'not_an_http_origin');
    }
    return value.replace(/\/+$/, '');
}

export function loadChannelsEdgeConfig(env: EdgeEnv): ChannelsEdgeConfig {
    const proxyUrl = required(env, 'CHANNELS_EDGE_EGRESS_PROXY_URL');
    try { parseProxyUrl(proxyUrl); } catch { throw new EdgeConfigError('CHANNELS_EDGE_EGRESS_PROXY_URL', 'not_a_proxy_url'); }
    return {
        custodyUrl: httpOrigin('EDGE_CUSTODY_URL', required(env, 'EDGE_CUSTODY_URL')),
        custodySecret: required(env, 'EDGE_CUSTODY_CHANNELS_EDGE_SECRET'),
        proxyUrl,
        runtimeOrigin: originOf(env, 'CHANNELS_EDGE_RUNTIME_URL'),
        baseDomain: baseDomainOf(env),
        graphBaseUrl: graphBaseUrlOf(env),
        webhookPort: integer(env, 'CHANNELS_EDGE_WEBHOOK_PORT', DEFAULT_WEBHOOK_PORT, 1, 65535),
        scopesIntervalMs: integer(env, 'CHANNELS_EDGE_SCOPES_INTERVAL_MS', 30_000, 1_000, 3_600_000),
        listIntervalMs: integer(env, 'CHANNELS_EDGE_LIST_INTERVAL_MS', 15_000, 1_000, 3_600_000),
        templateSyncIntervalMs: integer(env, 'CHANNELS_EDGE_TEMPLATE_SYNC_INTERVAL_MS', 300_000, 1_000, 86_400_000),
        reopenDelayMs: integer(env, 'CHANNELS_EDGE_REOPEN_DELAY_MS', 5_000, 100, 600_000),
        custodyTimeoutMs: integer(env, 'CHANNELS_EDGE_CUSTODY_TIMEOUT_MS', 5_000, 100, 60_000),
        providerTimeoutMs: integer(env, 'CHANNELS_EDGE_PROVIDER_TIMEOUT_MS', 20_000, 1_000, 120_000),
        providerMaxBodyBytes: integer(env, 'CHANNELS_EDGE_PROVIDER_MAX_BODY_BYTES', 1_048_576, 1_024, 16_777_216),
    };
}

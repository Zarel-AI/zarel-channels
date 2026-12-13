// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { loadChannelsEdgeConfig } from '../src/edge-config';

const ENV = {
    EDGE_CUSTODY_URL: 'http://edge-custody:3005',
    EDGE_CUSTODY_CHANNELS_EDGE_SECRET: 's3cret-value-that-must-not-leak',
    CHANNELS_EDGE_EGRESS_PROXY_URL: 'http://egress:4750',
    CHANNELS_EDGE_RUNTIME_URL: 'http://runtime-api:3001',
    ZAREL_BASE_DOMAIN: 'Zarel.local',
};

describe('the channels edge reads its configuration once and refuses a boot naming the variable, never the value', () => {
    it('reads a complete environment with its defaults', () => {
        expect(loadChannelsEdgeConfig(ENV)).toMatchObject({ baseDomain: 'zarel.local', webhookPort: 3022, runtimeOrigin: 'http://runtime-api:3001' });
    });

    it.each([
        ['EDGE_CUSTODY_URL', undefined], ['EDGE_CUSTODY_CHANNELS_EDGE_SECRET', ''],
        ['CHANNELS_EDGE_RUNTIME_URL', 'http://runtime-api:3001/v1'], ['ZAREL_BASE_DOMAIN', 'localhost'],
        ['CHANNELS_EDGE_EGRESS_PROXY_URL', 'http://user:pw@egress:4750'], ['CHANNELS_EDGE_WEBHOOK_PORT', '99999'],
    ])('refuses %s = %p', (name, value) => {
        const env: Record<string, string | undefined> = { ...ENV, [name]: value };
        const failure = ((): Error | undefined => { try { loadChannelsEdgeConfig(env); return undefined; } catch (e) { return e as Error; } })();
        expect(failure).toMatchObject({ variable: name });
        expect(failure?.message).not.toContain('s3cret');
        expect(failure?.message).not.toContain('user:pw');
    });
});

describe('the Graph API\'s address', () => {
    it('is Meta\'s unless told, and a told one is read with its path and no trailing slash', () => {
        expect(loadChannelsEdgeConfig(ENV).graphBaseUrl).toBe('https://graph.facebook.com/v23.0');
        expect(loadChannelsEdgeConfig({ ...ENV, CHANNELS_EDGE_GRAPH_BASE_URL: 'http://graph-stand-in:9000/v99/' }).graphBaseUrl).toBe('http://graph-stand-in:9000/v99');
    });

    it.each(['not a url', 'ftp://graph/v1', 'https://user:pw@graph/v1', 'https://graph/v1?token=x', 'https://graph/v1#x', 'https://graph/v1?', 'https://graph/v1#'])('refuses %p naming the variable, never the value', (value) => {
        const failure = ((): Error | undefined => { try { loadChannelsEdgeConfig({ ...ENV, CHANNELS_EDGE_GRAPH_BASE_URL: value }); return undefined; } catch (e) { return e as Error; } })();
        expect(failure).toMatchObject({ variable: 'CHANNELS_EDGE_GRAPH_BASE_URL' });
        expect(failure?.message).not.toContain('pw');
    });
});

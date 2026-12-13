// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The dev composition's control listener (`docs/policies/channels.md` §10): what Telegram does, driven by HTTP.
 *   `POST /control/update?host=<tenant host>&channel=<channel>&secret=<secret token>` posts the request body, as Telegram would, to the edge's own
 *   webhook server with the secret-token header, and answers the edge's status;
 *   `POST /control/update?...&signature=<X-Hub-Signature-256>` is the same for WhatsApp: the header Meta signs a delivery in;
 *   `GET /control/verify?host=<tenant host>&channel=<channel>&query=<the handshake's query string>` is Meta's verification GET;
 *   `GET /control/sent` answers what the edge sent through the fake Bot API, `GET /control/graph` what it sent through the fake Graph API.
 * It lives in `dev/`, never in `src/`.
 */

import { createServer, request, type Server } from 'node:http';
import type { FakeBotApi } from './fake-bot-api.js';
import type { FakeGraphApi } from './fake-graph-api.js';

export interface ControlOptions {
    readonly bot: FakeBotApi;
    readonly graph: FakeGraphApi;
    /** `http://127.0.0.1:<webhook port>`: the edge's own webhook server. */
    readonly webhookOrigin: string;
}

/** `fetch` drops a `Host` header it is given, and the edge routes by it: so the delivery goes through `node:http`. */
async function toEdge(origin: string, host: string, channel: string, method: 'GET' | 'POST', headers: Record<string, string>, query: string, body: Buffer): Promise<{ status: number; body: string }> {
    const target = new URL(`/channels/${encodeURIComponent(channel)}/webhook`, origin);
    return await new Promise((resolve, reject) => {
        const req = request({
            host: target.hostname, port: target.port, path: `${target.pathname}${query === '' ? '' : `?${query}`}`, method,
            headers: { host, 'content-type': 'application/json', ...headers },
        }, (reply) => {
            let text = '';
            reply.on('data', (chunk: Buffer) => { text += chunk.toString(); });
            reply.on('end', () => { resolve({ status: reply.statusCode ?? 502, body: text }); });
        });
        req.on('error', reject);
        req.end(method === 'POST' ? body : undefined);
    });
}

export function controlServer(options: ControlOptions): Server {
    return createServer((req, res) => {
        void (async (): Promise<void> => {
            const url = new URL(req.url ?? '/', 'http://control.invalid');
            if (req.method === 'GET' && url.pathname === '/control/sent') {
                res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(options.bot.calls));
                return;
            }
            if (req.method === 'GET' && url.pathname === '/control/graph') {
                res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(options.graph.calls));
                return;
            }
            const host = url.searchParams.get('host');
            const channel = url.searchParams.get('channel');
            if (host === null || channel === null) {
                res.writeHead(404).end();
                return;
            }
            if (req.method === 'GET' && url.pathname === '/control/verify') {
                const answer = await toEdge(options.webhookOrigin, host, channel, 'GET', {}, url.searchParams.get('query') ?? '', Buffer.alloc(0));
                res.writeHead(answer.status).end(answer.body);
                return;
            }
            if (req.method !== 'POST' || url.pathname !== '/control/update') {
                res.writeHead(404).end();
                return;
            }
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(chunk as Buffer);
            const signature = url.searchParams.get('signature');
            const headers: Record<string, string> = signature === null ? { 'x-telegram-bot-api-secret-token': url.searchParams.get('secret') ?? '' } : { 'x-hub-signature-256': signature };
            const answer = await toEdge(options.webhookOrigin, host, channel, 'POST', headers, '', Buffer.concat(chunks));
            res.writeHead(answer.status).end();
        })().catch(() => { res.writeHead(502).end(); });
    });
}

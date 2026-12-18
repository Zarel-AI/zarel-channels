// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CustodyClient, CustodyRefusedError, type EdgeScope } from '../src/custody-client';

const SCOPE: EdgeScope = { tenant: 'acme', channel: 'pizzeria', transport: 'telegram-bot', version: '2026-12-05T10:00:00.000Z' };

function custody(answers: Record<string, { status: number; json: unknown }>): Promise<{ server: Server; client: CustodyClient; seen: Array<{ path: string; auth: string | undefined; body: unknown }> }> {
    const seen: Array<{ path: string; auth: string | undefined; body: unknown }> = [];
    return new Promise((resolve) => {
        const server = createServer((req, res) => {
            const chunks: Buffer[] = [];
            req.on('data', (c: Buffer) => chunks.push(c));
            req.on('end', () => {
                seen.push({ path: req.url ?? '', auth: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString() || '{}') });
                const a = answers[req.url ?? ''] ?? { status: 404, json: { error: 'not_found' } };
                res.writeHead(a.status, { 'content-type': 'application/json' });
                res.end(JSON.stringify(a.json));
            });
        });
        server.listen(0, '127.0.0.1', () => resolve({ server, seen, client: new CustodyClient({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, secret: 'edge-secret', timeoutMs: 2000 }) }));
    });
}
const B = '/internal/channels/edge';

describe('the channels edge asks custody under its own secret', () => {
    it('reads what custody answers, each under the edge secret', async () => {
        const { server, client, seen } = await custody({
            [`${B}/scopes`]: { status: 200, json: { scopes: [SCOPE] } },
            [`${B}/credential`]: { status: 200, json: { credential: 'a.b.c', expires_at: '2027-01-01T00:00:00Z' } },
            [`${B}/webhook`]: { status: 200, json: { webhook_secret: 'whs', handshake_verifier: 'v', settings: { phone_number_id: '1055' } } },
            [`${B}/send`]: { status: 200, json: { bot_token: 'tok', settings: { phone_number_id: '1055' } } },
            [`${B}/registration`]: { status: 200, json: { bot_token: 'tok', webhook_secret: 'whs', settings: {} } },
            [`${B}/party/introduce`]: { status: 200, json: { party_ref: 'ref' } },
            [`${B}/party/recipient`]: { status: 200, json: { reply_to: '42', last_inbound_at: '2026-12-06T10:00:00.000Z', locale_hint: { kind: 'country', value: 'AR' } } },
            [`${B}/party/moved`]: { status: 200, json: { moved: true } },
            [`${B}/party/inbound`]: { status: 200, json: {} },
        });
        try {
            expect(await client.scopes()).toEqual([SCOPE]);
            expect(await client.edgeCredential('acme', 'pizzeria')).toEqual({ credential: 'a.b.c', expires_at: '2027-01-01T00:00:00Z' });
            expect(await client.webhook(SCOPE)).toEqual({ secret: 'whs', handshakeVerifier: 'v', settings: { phone_number_id: '1055' } });
            expect(await client.sendCredential(SCOPE)).toEqual({ token: 'tok', settings: { phone_number_id: '1055' } });
            expect(await client.registration(SCOPE)).toEqual({ botToken: 'tok', webhookSecret: 'whs', settings: {} });
            expect(await client.introduce(SCOPE, '42')).toBe('ref');
            expect(await client.recipientOf(SCOPE, 'ref')).toBe('42');
            expect(await client.reachOf(SCOPE, 'ref')).toEqual({ replyTo: '42', lastInboundAt: new Date('2026-12-06T10:00:00.000Z'), localeHint: { kind: 'country', value: 'AR' } });
            expect(await client.moved(SCOPE, '42', '43')).toBe(true);
            await client.recordInbound(SCOPE, 'ref', new Date('2026-12-06T10:00:00.000Z'));
            expect(seen.find((s) => s.path.endsWith('/party/inbound'))?.body).toEqual({ tenant: 'acme', channel: 'pizzeria', party_ref: 'ref', at: '2026-12-06T10:00:00.000Z' });
            expect(seen.every((s) => s.auth === 'Bearer edge-secret')).toBe(true);
            expect(seen.find((s) => s.path.endsWith('/send'))?.body).toEqual({ tenant: 'acme', channel: 'pizzeria', transport: 'telegram-bot' });
        } finally { server.close(); }
    });

    it('tells a refusal by custody\'s own code, a party it never saw as null, and an answer it does not define as a fault', async () => {
        const { server, client } = await custody({
            [`${B}/webhook`]: { status: 404, json: { error: 'channel_not_connected' } },
            [`${B}/party/recipient`]: { status: 404, json: { error: 'party_not_found' } },
            [`${B}/send`]: { status: 502, json: { error: 'something_else' } },
            [`${B}/credential`]: { status: 200, json: { credential: 1 } },
            [`${B}/registration`]: { status: 200, json: { bot_token: 'tok', webhook_secret: 'whs', settings: [1] } },
        });
        try {
            await expect(client.webhook(SCOPE)).rejects.toMatchObject({ refusal: 'channel_not_connected', status: 404 });
            expect(await client.recipientOf(SCOPE, 'x')).toBeNull();
            await expect(client.sendCredential(SCOPE)).rejects.toBeInstanceOf(CustodyRefusedError);
            await expect(client.sendCredential(SCOPE)).rejects.toMatchObject({ refusal: 'fault' });
            await expect(client.edgeCredential('acme', 'pizzeria')).rejects.toMatchObject({ refusal: 'fault' });
            await expect(client.registration(SCOPE)).rejects.toMatchObject({ refusal: 'fault' });
        } finally { server.close(); }
    });
});

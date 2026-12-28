// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { createHmac } from 'node:crypto';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { EgressHttp, EgressHttpRequest } from '@zarel-ai/egress-http';
import { loadChannelsEdgeConfig } from '../src/edge-config';
import { CustodyRefusedError, type EdgeScope } from '../src/custody-client';
import { composeEdge, webhookUrlOf, type ChannelClients, type EdgeRuntimeOptions } from '../src/edge-runtime';
import type { EdgeLogEvent, EdgeLogFields } from '../src/edge-log';

const SCOPE: EdgeScope = { tenant: 'acme', channel: 'pizzeria', transport: 'telegram-bot', version: '2026-12-05T10:00:00.000Z' };
const BOT_TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
const SECRET = 'webhook-secret-0123456789';
const config = loadChannelsEdgeConfig({
    EDGE_CUSTODY_URL: 'http://c:1', EDGE_CUSTODY_CHANNELS_EDGE_SECRET: 's', CHANNELS_EDGE_EGRESS_PROXY_URL: 'http://p:1',
    CHANNELS_EDGE_RUNTIME_URL: 'http://r:1', ZAREL_BASE_DOMAIN: 'zarel.local', CHANNELS_EDGE_SCOPES_INTERVAL_MS: '3600000', CHANNELS_EDGE_LIST_INTERVAL_MS: '3600000',
});
const UPDATE = JSON.stringify({ update_id: 900001, message: { message_id: 5, date: 1700000000, text: 'una muzzarella', from: { id: 7000000001, is_bot: false }, chat: { id: 7000000001, type: 'private' } } });

function build(over: { scope?: EdgeScope; custody?: Partial<EdgeRuntimeOptions['custody']>; claimable?: Array<{ id: string }>; templates?: Array<Record<string, unknown>>; botAnswer?: { status: number; body: string }; configEnv?: Record<string, string> } = {}): {
    edge: ReturnType<typeof composeEdge>; logs: Array<[EdgeLogEvent, EdgeLogFields | undefined]>; calls: string[]; sent: EgressHttpRequest[]; introduced: string[];
} {
    const logs: Array<[EdgeLogEvent, EdgeLogFields | undefined]> = [];
    const calls: string[] = [];
    const sent: EgressHttpRequest[] = [];
    const introduced: string[] = [];
    const botAnswer = over.botAnswer ?? { status: 200, body: JSON.stringify({ ok: true, result: { message_id: 31 } }) };
    const http: EgressHttp = { send: async (r) => { sent.push(r); return { status: botAnswer.status, headers: {}, body: r.url.endsWith('/setWebhook') ? '{"ok":true,"result":true}' : botAnswer.body }; } };
    const channels = {
        mint: async (): Promise<{ token: string; expires_at: string }> => { calls.push('mint'); return { token: 'party-token', expires_at: 'x' }; },
        claimable: async (): Promise<{ directives: Array<{ id: string }> }> => ({ directives: over.claimable ?? [] }),
        subscribe: (): { close: () => void } => ({ close: (): void => undefined }),
        directive: async (): Promise<{ recipient_ref: string }> => ({ recipient_ref: 'ref-1' }),
        fetch: async (id: string): Promise<Record<string, unknown>> => { calls.push(`fetch ${id}`); return { id, channel_name: 'pizzeria', recipient_ref: 'ref-1', content_ref: 'c', delivery_mode: 'freeform', correlation: { session_key: 's', turn_seq: 1 }, content: 'una muzzarella, $9', lease_token: 'lease-1' }; },
        markSending: async (id: string): Promise<Record<string, never>> => { calls.push(`sending ${id}`); return {}; },
        report: async (id: string, _lease: string, result: { status: string }): Promise<Record<string, never>> => { calls.push(`report ${id} ${result.status}`); return {}; },
        providerStatus: async (): Promise<Record<string, never>> => ({}),
        templates: async (): Promise<{ templates: Array<Record<string, unknown>> }> => { return { templates: over.templates ?? [] }; },
        templateApproval: async (id: string, version: number, report: { status: string }): Promise<Record<string, never>> => { calls.push(`approval ${id} v${String(version)} ${report.status}`); return {}; },
    };
    const clients: ChannelClients = {
        channels: channels as never,
        ops: { runtime: { channels } } as never,
        partyClientFor: (): ReturnType<ChannelClients['partyClientFor']> => ({ runtime: { channels: { act: async (action: { kind: string }): Promise<{ text: string }> => { calls.push(`act ${action.kind}`); return { text: action.kind === 'link' ? 'Linked.' : 'You approved it.' }; } }, conversation: { sessions: { list: async () => [{ session_key: 'open-1' }], create: async () => ({ session_key: 'fresh' }) }, send: async (): Promise<Record<string, never>> => { calls.push('turn'); return {}; } } } }),
    };
    const edge = composeEdge({
        config: over.configEnv === undefined ? config : { ...config, ...over.configEnv },
        custody: {
            scopes: async () => [over.scope ?? SCOPE],
            edgeCredential: async () => ({ credential: 'a.b.c', expires_at: '2099-01-01T00:00:00Z' }),
            webhook: async () => ({ secret: SECRET, handshakeVerifier: null, settings: {} }),
            sendCredential: async () => ({ token: BOT_TOKEN, settings: {} }),
            registration: async () => ({ botToken: BOT_TOKEN, webhookSecret: SECRET, settings: {} }),
            introduce: async (_s, address) => { introduced.push(address); return 'ref-1'; },
            recipientOf: async (_s, ref) => (ref === 'ref-1' ? '7000000001' : null),
            moved: async () => false,
            recordInbound: async () => undefined,
            reachOf: async () => null,
            ...over.custody,
        },
        http,
        clientsFor: () => clients,
        hostOf: (tenant) => `${tenant}.zarel.local`,
        now: () => new Date('2026-12-05T00:00:00Z'),
        log: (event, fields) => { logs.push([event, fields]); },
    });
    return { edge, logs, calls, sent, introduced };
}

async function serve(edge: ReturnType<typeof composeEdge>): Promise<string> {
    edge.supervisor.start();
    await edge.supervisor.refresh();
    await new Promise<void>((resolve) => { edge.server.listen(0, '127.0.0.1', resolve); });
    return `http://127.0.0.1:${(edge.server.address() as AddressInfo).port}`;
}
const stop = (edge: ReturnType<typeof composeEdge>): void => { edge.supervisor.stop(); edge.server.closeAllConnections(); edge.server.close(); };
/** A delivery with its own Host header: `fetch` replaces a forbidden header with the URL's authority, `http.request` does not. */
const deliver = (base: string, body: string, headers: Record<string, string>, host = 'acme.zarel.local', path = '/channels/pizzeria/webhook'): Promise<number> =>
    new Promise((resolve, reject) => {
        const url = new URL(base);
        const req = request({ host: url.hostname, port: url.port, path, method: 'POST', headers: { ...headers, host } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
        req.on('error', reject);
        req.end(body);
    });

describe('the channels edge', () => {
    it('admits a delivery with the secret custody holds: one governed turn, the party keyed by custody, and nothing logged of the person', async () => {
        const { edge, calls, introduced, logs } = build();
        const base = await serve(edge);
        try {
            expect(await deliver(base, UPDATE, { 'x-telegram-bot-api-secret-token': SECRET })).toBe(200);
            expect(calls).toEqual(['mint', 'turn']);
            expect(introduced).toEqual(['7000000001']);
            expect(JSON.stringify(logs)).not.toMatch(/7000000001|muzzarella|ref-1|webhook-secret|AAHdq/);
        } finally { stop(edge); }
    });

    it('takes a press of a notice\'s button as the party\'s decision, never a turn, and says the answer on the press and on the message', async () => {
        const { edge, calls, sent } = build();
        const base = await serve(edge);
        try {
            const press = JSON.stringify({
                update_id: 900003,
                callback_query: {
                    id: 'cbq-1', data: 'A'.repeat(22), from: { id: 7000000001, is_bot: false, language_code: 'en' },
                    message: { message_id: 31, date: 1700000000, text: 'Approval requested', chat: { id: 7000000001, type: 'private' } },
                },
            });
            expect(await deliver(base, press, { 'x-telegram-bot-api-secret-token': SECRET })).toBe(200);
            expect(calls).toEqual(['mint', 'act approval_decision']);
            const answered = sent.find((r) => r.url.endsWith('/answerCallbackQuery'));
            expect(JSON.parse(answered!.body!)).toEqual({ callback_query_id: 'cbq-1', text: 'You approved it.' });
            const edited = sent.find((r) => r.url.endsWith('/editMessageText'));
            expect(JSON.parse(edited!.body!)).toEqual({ chat_id: '7000000001', message_id: 31, text: 'Approval requested\n\nYou approved it.', reply_markup: { inline_keyboard: [] } });
        } finally { stop(edge); }
    });

    it('refuses a wrong or missing secret before any runtime call, and a body that is no update', async () => {
        const { edge, calls } = build();
        const base = await serve(edge);
        try {
            expect(await deliver(base, UPDATE, { 'x-telegram-bot-api-secret-token': 'wrong' })).toBe(401);
            expect(await deliver(base, UPDATE, {})).toBe(401);
            expect(await deliver(base, '{"not":"an update"}', { 'x-telegram-bot-api-secret-token': SECRET })).toBe(400);
            expect(calls).toEqual([]);
        } finally { stop(edge); }
    });

    it('ignores a conversation that is not private: answered 200 so Telegram stops, and no runtime call', async () => {
        const { edge, calls } = build();
        const base = await serve(edge);
        try {
            const group = JSON.stringify({ update_id: 900002, message: { message_id: 6, date: 1700000000, text: 'hola', from: { id: 7000000001, is_bot: false }, chat: { id: -100123, type: 'supergroup' } } });
            expect(await deliver(base, group, { 'x-telegram-bot-api-secret-token': SECRET })).toBe(200);
            expect(calls).toEqual([]);
        } finally { stop(edge); }
    });

    it('answers 404 for a host or a channel it does not serve, and 503 when custody cannot be asked, so the provider sends it again', async () => {
        const down = build({ custody: { webhook: async () => { throw new CustodyRefusedError('fault', 502); } } });
        const base = await serve(down.edge);
        try {
            expect(await deliver(base, UPDATE, {}, 'other.zarel.local')).toBe(404);
            expect(await deliver(base, UPDATE, {}, 'acme.zarel.local', '/channels/nope/webhook')).toBe(404);
            expect(await deliver(base, UPDATE, { 'x-telegram-bot-api-secret-token': SECRET })).toBe(503);
            expect(down.calls).toEqual([]);
        } finally { stop(down.edge); }
    });

    it('registers the webhook at the tenant\'s own host with the secret custody holds', async () => {
        const { edge, sent } = build();
        const base = await serve(edge);
        try {
            await new Promise((r) => setTimeout(r, 50));
            const set = sent.find((r) => r.url.endsWith('/setWebhook'));
            expect(set).toBeDefined();
            expect(JSON.parse(set!.body!)).toMatchObject({ url: webhookUrlOf(SCOPE, 'acme.zarel.local'), secret_token: SECRET });
            expect(await fetch(`${base}/health`).then((r) => r.status)).toBe(200);
        } finally { stop(edge); }
    });

    it('delivers a claimable directive: claim, sending, the Bot API call to the party custody reaches, and the result reported', async () => {
        const { edge, calls, sent } = build({ claimable: [{ id: 'd-1' }] });
        await serve(edge);
        try {
            await new Promise((r) => setTimeout(r, 100));
            expect(calls).toEqual(['fetch d-1', 'sending d-1', 'report d-1 accepted']);
            const send = sent.find((r) => r.url.endsWith('/sendMessage'));
            expect(JSON.parse(send!.body!)).toEqual({ chat_id: '7000000001', text: 'una muzzarella, $9' });
        } finally { stop(edge); }
    });

    it('reports a send Telegram did not answer as unknown, and never sends it again', async () => {
        const { edge, calls, sent } = build({ claimable: [{ id: 'd-1' }], botAnswer: { status: 502, body: '' } });
        await serve(edge);
        try {
            await new Promise((r) => setTimeout(r, 100));
            expect(calls).toEqual(['fetch d-1', 'sending d-1', 'report d-1 unknown']);
            expect(sent.filter((r) => r.url.endsWith('/sendMessage'))).toHaveLength(1);
        } finally { stop(edge); }
    });

    it('does not register a secret Telegram would refuse', async () => {
        const { edge, sent, logs } = build({ custody: { registration: async () => ({ botToken: BOT_TOKEN, webhookSecret: 'has a space', settings: {} }) } });
        await serve(edge);
        try {
            await new Promise((r) => setTimeout(r, 50));
            expect(sent.some((r) => r.url.endsWith('/setWebhook'))).toBe(false);
            expect(logs.some(([event, fields]) => event === 'registration_fault' && fields?.reason === 'refused')).toBe(true);
        } finally { stop(edge); }
    });

    it('stops serving a channel custody no longer lists', async () => {
        let listed: EdgeScope[] = [SCOPE];
        const { edge } = build({ custody: { scopes: async () => listed } });
        const base = await serve(edge);
        try {
            expect(await deliver(base, UPDATE, { 'x-telegram-bot-api-secret-token': SECRET })).toBe(200);
            listed = [];
            await edge.supervisor.refresh();
            expect(await deliver(base, UPDATE, { 'x-telegram-bot-api-secret-token': SECRET })).toBe(404);
        } finally { stop(edge); }
    });

    it('registers the webhook again when the credential is written again: a replaced token carries a new secret the provider holds none of', async () => {
        let listed: EdgeScope[] = [SCOPE];
        const { edge, sent } = build({ custody: { scopes: async () => listed } });
        await serve(edge);
        try {
            await new Promise((r) => setTimeout(r, 50));
            expect(sent.filter((r) => r.url.endsWith('/setWebhook'))).toHaveLength(1);
            await edge.supervisor.refresh();
            await new Promise((r) => setTimeout(r, 50));
            expect(sent.filter((r) => r.url.endsWith('/setWebhook'))).toHaveLength(1);
            listed = [{ ...SCOPE, version: '2026-12-05T11:00:00.000Z' }];
            await edge.supervisor.refresh();
            await new Promise((r) => setTimeout(r, 50));
            expect(sent.filter((r) => r.url.endsWith('/setWebhook'))).toHaveLength(2);
        } finally { stop(edge); }
    });
});

describe('the channels edge, for a WhatsApp number', () => {
    const WA_SCOPE: EdgeScope = { tenant: 'acme', channel: 'pizzeria', transport: 'whatsapp-cloud', version: '2026-12-06T10:00:00.000Z' };
    const APP_SECRET = 'the-tenants-own-app-secret';
    const VERIFY_TOKEN = 'handshake-token';
    const USER_ID = 'AR.13491208655302741918';
    const GRAPH_OK = { status: 200, body: JSON.stringify({ messages: [{ id: 'wamid.OUT' }] }) };
    const MESSAGE = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', messages: [{ from_user_id: USER_ID, id: 'wamid.IN', type: 'text', timestamp: '1700000000', text: { body: 'una muzzarella' } }] } }] }] });
    const sign = (body: string): string => `sha256=${createHmac('sha256', APP_SECRET).update(body, 'utf8').digest('hex')}`;
    const waCustody = (over: Partial<EdgeRuntimeOptions['custody']> = {}): Partial<EdgeRuntimeOptions['custody']> => ({
        webhook: async () => ({ secret: APP_SECRET, handshakeVerifier: VERIFY_TOKEN, settings: { phone_number_id: '1055', waba_id: '2077' } }),
        sendCredential: async () => ({ token: 'EAAGtoken', settings: { phone_number_id: '1055', waba_id: '2077' } }),
        ...over,
    });
    const get = (base: string, query: string, host = 'acme.zarel.local', path = '/channels/pizzeria/webhook'): Promise<{ status: number; body: string }> =>
        new Promise((resolve, reject) => {
            const url = new URL(base);
            const req = request({ host: url.hostname, port: url.port, path: `${path}?${query}`, method: 'GET', headers: { host } }, (res) => {
                let body = '';
                res.on('data', (c: Buffer) => { body += c.toString(); });
                res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }); });
            });
            req.on('error', reject);
            req.end();
        });

    it('admits a delivery signed with the tenant\'s app secret: one governed turn, the party keyed by custody, the window opened, and nothing logged of the person', async () => {
        const recorded: Array<[string, Date]> = [];
        const { edge, calls, introduced, logs } = build({ scope: WA_SCOPE, custody: waCustody({ recordInbound: async (_s, ref, at) => { recorded.push([ref, at]); } }) });
        const base = await serve(edge);
        try {
            expect(await deliver(base, MESSAGE, { 'x-hub-signature-256': sign(MESSAGE) })).toBe(200);
            expect(calls).toEqual(['mint', 'turn']);
            expect(introduced).toEqual([USER_ID]);
            expect(recorded).toEqual([['ref-1', new Date(1700000000 * 1000)]]);
            expect(JSON.stringify(logs)).not.toMatch(/AR\.1349|muzzarella|ref-1|app-secret|EAAG/);
        } finally { stop(edge); }
    });

    it('brings the provider in line with the contract at boot: a template it was never asked about is submitted to the tenant\'s own account, and its approval written to the runtime', async () => {
        const template = { template_id: 'recordatorio-pago', version: 1, variables: [{ name: 'monto' }], category: 'utility', locales: [{ locale: 'es', body: 'Hola {{monto}}', approval: 'pending', submitted: false }] };
        const { edge, calls, sent, logs } = build({
            scope: WA_SCOPE, templates: [template],
            botAnswer: { status: 200, body: JSON.stringify({ id: '555', status: 'PENDING' }) },
            custody: waCustody({ sendCredential: async () => ({ token: 'EAAGtoken', settings: { phone_number_id: '1055', waba_id: '2077' } }) }),
        });
        await serve(edge);
        try {
            await new Promise((r) => setTimeout(r, 100));
            const submission = sent.find((r) => r.url.endsWith('/2077/message_templates'));
            expect(submission?.method).toBe('POST');
            expect(JSON.parse(submission!.body!).name).toBe('recordatorio_pago_v1');
            expect(calls).toContain('approval recordatorio-pago v1 pending');
            expect(logs.filter(([event]) => event === 'template_sync_fault')).toEqual([]);
        } finally { stop(edge); }
    });

    it('refuses a missing or wrong signature before any runtime call, and a body that is no webhook', async () => {
        const { edge, calls } = build({ scope: WA_SCOPE, custody: waCustody() });
        const base = await serve(edge);
        try {
            expect(await deliver(base, MESSAGE, { 'x-hub-signature-256': 'sha256=deadbeef' })).toBe(401);
            expect(await deliver(base, MESSAGE, {})).toBe(401);
            const junk = '{"not":"a webhook"}';
            expect(await deliver(base, junk, { 'x-hub-signature-256': sign(junk) })).toBe(400);
            expect(calls).toEqual([]);
        } finally { stop(edge); }
    });

    it('answers Meta\'s handshake with the challenge only for the verify token the tenant set, and 403 otherwise', async () => {
        const { edge, logs } = build({ scope: WA_SCOPE, custody: waCustody() });
        const base = await serve(edge);
        try {
            expect(await get(base, `hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=1158201444`)).toEqual({ status: 200, body: '1158201444' });
            expect((await get(base, 'hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1158201444')).status).toBe(403);
            expect((await get(base, `hub.mode=unsubscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=1`)).status).toBe(403);
            expect((await get(base, `hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=%3Cscript%3E`)).status).toBe(403);
            expect((await get(base, 'hub.mode=subscribe&hub.challenge=1')).status).toBe(403);
            expect(logs.filter(([event]) => event === 'webhook_verified')).toHaveLength(1);
            expect(logs.filter(([event, fields]) => event === 'webhook_refused' && fields?.['status'] === 403).length).toBeGreaterThanOrEqual(3);
            expect((await get(base, `hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=1`, 'other.zarel.local')).status).toBe(404);
        } finally { stop(edge); }
    });

    it('reads the verify token only as the handshake verifier custody hands the verification: a value under the settings verifies nothing', async () => {
        const { edge } = build({ scope: WA_SCOPE, custody: waCustody({ webhook: async () => ({ secret: APP_SECRET, handshakeVerifier: null, settings: { verify_token: VERIFY_TOKEN } }) }) });
        const base = await serve(edge);
        try {
            expect((await get(base, `hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=1`)).status).toBe(403);
        } finally { stop(edge); }
    });

    it('refuses a handshake when custody cannot be asked, so Meta tries again', async () => {
        const { edge } = build({ scope: WA_SCOPE, custody: waCustody({ webhook: async () => { throw new CustodyRefusedError('fault', 502); } }) });
        const base = await serve(edge);
        try {
            expect((await get(base, 'hub.mode=subscribe&hub.verify_token=x&hub.challenge=1')).status).toBe(503);
        } finally { stop(edge); }
    });

    it('a transport that has no handshake answers a GET 405, as ever', async () => {
        const { edge } = build();
        const base = await serve(edge);
        try {
            expect((await get(base, 'hub.mode=subscribe&hub.challenge=1')).status).toBe(405);
        } finally { stop(edge); }
    });

    it('delivers a claimable directive inside the window: the Graph call to the user id custody reaches the party at, the directive id as callback data, the result reported', async () => {
        const { edge, calls, sent } = build({
            scope: WA_SCOPE, claimable: [{ id: 'd-1' }], botAnswer: GRAPH_OK,
            custody: waCustody({ reachOf: async () => ({ replyTo: USER_ID, lastInboundAt: new Date('2026-12-04T12:00:00Z'), localeHint: null }) }),
        });
        await serve(edge);
        try {
            await new Promise((r) => setTimeout(r, 100));
            expect(calls).toEqual(['fetch d-1', 'sending d-1', 'report d-1 accepted']);
            const graph = sent.find((r) => r.url.endsWith('/1055/messages'));
            expect(graph!.url).toBe('https://graph.facebook.com/v23.0/1055/messages');
            expect(graph!.headers['authorization']).toBe('Bearer EAAGtoken');
            expect(JSON.parse(graph!.body!)).toEqual({ messaging_product: 'whatsapp', recipient: USER_ID, type: 'text', text: { body: 'una muzzarella, $9' }, biz_opaque_callback_data: 'd-1' });
        } finally { stop(edge); }
    });

    it('never sends freeform text outside the 24-hour window: the directive is reported failed (terminal) and no Graph call is made', async () => {
        const { edge, calls, sent } = build({
            scope: WA_SCOPE, claimable: [{ id: 'd-1' }], botAnswer: GRAPH_OK,
            custody: waCustody({ reachOf: async () => ({ replyTo: USER_ID, lastInboundAt: new Date('2026-12-03T23:59:59Z'), localeHint: null }) }),
        });
        await serve(edge);
        try {
            await new Promise((r) => setTimeout(r, 100));
            expect(calls).toEqual(['fetch d-1', 'sending d-1', 'report d-1 failed']);
            expect(sent.some((r) => r.url.endsWith('/messages'))).toBe(false);
        } finally { stop(edge); }
    });

    it('reports a send Meta did not answer as unknown, and never sends it again', async () => {
        const { edge, calls, sent } = build({
            scope: WA_SCOPE, claimable: [{ id: 'd-1' }], botAnswer: { status: 502, body: '' },
            custody: waCustody({ reachOf: async () => ({ replyTo: USER_ID, lastInboundAt: new Date('2026-12-04T12:00:00Z'), localeHint: null }) }),
        });
        await serve(edge);
        try {
            await new Promise((r) => setTimeout(r, 100));
            expect(calls).toEqual(['fetch d-1', 'sending d-1', 'report d-1 unknown']);
            expect(sent.filter((r) => r.url.endsWith('/messages'))).toHaveLength(1);
        } finally { stop(edge); }
    });

    it('calls the Graph API where the configuration says, and registers nothing at Meta: the tenant sets the address in its own console', async () => {
        const { edge, sent, logs } = build({
            scope: WA_SCOPE, claimable: [{ id: 'd-1' }], botAnswer: GRAPH_OK, configEnv: { graphBaseUrl: 'http://graph-stand-in:9000/v99' },
            custody: waCustody({ reachOf: async () => ({ replyTo: USER_ID, lastInboundAt: new Date('2026-12-04T12:00:00Z'), localeHint: null }) }),
        });
        await serve(edge);
        try {
            await new Promise((r) => setTimeout(r, 100));
            expect(sent.map((r) => r.url)).toEqual(['http://graph-stand-in:9000/v99/1055/messages']);
            expect(logs.some(([event]) => event === 'registered')).toBe(true);
        } finally { stop(edge); }
    });
});

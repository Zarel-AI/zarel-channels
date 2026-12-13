// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/** The Bot API client: what it sends, and how every answer — or none — becomes an outcome the runtime can settle a directive with. */
import type { EgressHttp, EgressHttpRequest, EgressHttpResponse } from '@zarel-ai/egress-http';
import { createTelegramBotClient } from '../../src/infrastructure/telegram/telegram-bot-client';

const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';

function scripted(answer: EgressHttpResponse | Error): { http: EgressHttp; sent: EgressHttpRequest[] } {
    const sent: EgressHttpRequest[] = [];
    return {
        sent,
        http: { send: async (request: EgressHttpRequest): Promise<EgressHttpResponse> => { sent.push(request); if (answer instanceof Error) throw answer; return answer; } },
    };
}
const json = (status: number, body: unknown): EgressHttpResponse => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('sendMessage', () => {
    it('posts the text to the conversation under the bot token, and reads the message id from the answer', async () => {
        const { http, sent } = scripted(json(200, { ok: true, result: { message_id: 77 } }));
        const outcome = await createTelegramBotClient({ http, botToken: TOKEN }).sendText('4242', 'Hola');
        expect(outcome).toEqual({ outcome: 'accepted', messageId: '77' });
        expect(sent).toHaveLength(1);
        expect(sent[0]!.method).toBe('POST');
        expect(sent[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
        expect(JSON.parse(sent[0]!.body!)).toEqual({ chat_id: '4242', text: 'Hola' });
        expect(sent[0]!.headers['content-type']).toBe('application/json');
    });

    it.each([400, 401, 403, 404])('an answer of %i from Telegram is a refusal: it will not deliver this', async (status) => {
        const { http } = scripted(json(status, { ok: false, error_code: status, description: 'Forbidden: bot was blocked by the user' }));
        expect(await createTelegramBotClient({ http, botToken: TOKEN }).sendText('4242', 'Hola')).toEqual({ outcome: 'refused' });
    });

    it.each([429, 500, 502, 503])('an answer of %i is unknown: the message may have been taken', async (status) => {
        const { http } = scripted(json(status, { ok: false, error_code: status, description: 'x' }));
        expect(await createTelegramBotClient({ http, botToken: TOKEN }).sendText('4242', 'Hola')).toEqual({ outcome: 'unknown' });
    });

    it('no answer at all is unknown, never a refusal', async () => {
        const { http } = scripted(new Error('socket hang up'));
        expect(await createTelegramBotClient({ http, botToken: TOKEN }).sendText('4242', 'Hola')).toEqual({ outcome: 'unknown' });
    });

    it.each([
        ['a body that is not JSON', { status: 200, headers: {}, body: '<html>' }],
        ['a 200 that says ok:false', json(200, { ok: false })],
        ['a 200 with no message id', json(200, { ok: true, result: {} })],
        ['a 200 whose message id is not a number', json(200, { ok: true, result: { message_id: 'x' } })],
    ])('%s is unknown', async (_name, answer) => {
        const { http } = scripted(answer);
        expect(await createTelegramBotClient({ http, botToken: TOKEN }).sendText('4242', 'Hola')).toEqual({ outcome: 'unknown' });
    });

    it('a 4xx whose body is unreadable is still a refusal: the status says Telegram refused it', async () => {
        const { http } = scripted({ status: 403, headers: {}, body: 'nope' });
        expect(await createTelegramBotClient({ http, botToken: TOKEN }).sendText('4242', 'Hola')).toEqual({ outcome: 'refused' });
    });
});

describe('the bot token', () => {
    it('is in no value the client returns or throws', async () => {
        const { http } = scripted(new Error(`connect failed to https://api.telegram.org/bot${TOKEN}/sendMessage`));
        const client = createTelegramBotClient({ http, botToken: TOKEN });
        expect(JSON.stringify(await client.sendText('4242', 'x'))).not.toContain(TOKEN);
        expect(JSON.stringify(await client.getMe())).not.toContain(TOKEN);
        expect(JSON.stringify(await client.setWebhook('https://e.example/hook', 's'))).not.toContain(TOKEN);
        expect(JSON.stringify(await client.deleteWebhook())).not.toContain(TOKEN);
    });

    it('a token that is not a Bot API token is refused at construction, so it is never put in a URL', () => {
        const { http } = scripted(json(200, {}));
        for (const bad of ['', 'abc', '12:ab/cd', '12:ab cd', '12:ab?x=1', '../x']) {
            expect(() => createTelegramBotClient({ http, botToken: bad })).toThrow();
        }
    });
});

describe('the management calls', () => {
    it('getMe answers the bot identity it was connected as', async () => {
        const { http, sent } = scripted(json(200, { ok: true, result: { id: 99, is_bot: true, username: 'pizzeria_bot' } }));
        expect(await createTelegramBotClient({ http, botToken: TOKEN }).getMe()).toEqual({ outcome: 'ok', value: { id: '99', username: 'pizzeria_bot' } });
        expect(sent[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/getMe`);
        expect(sent[0]!.method).toBe('GET');
    });

    it('setWebhook registers the URL with the secret token and only the updates a turn needs', async () => {
        const { http, sent } = scripted(json(200, { ok: true, result: true }));
        expect(await createTelegramBotClient({ http, botToken: TOKEN }).setWebhook('https://e.example/channels/x/webhook', 'sekret_1')).toEqual({ outcome: 'ok', value: undefined });
        expect(JSON.parse(sent[0]!.body!)).toEqual({ url: 'https://e.example/channels/x/webhook', secret_token: 'sekret_1', allowed_updates: ['message'], drop_pending_updates: false });
    });

    it('deleteWebhook leaves the pending updates where they are', async () => {
        const { http, sent } = scripted(json(200, { ok: true, result: true }));
        expect(await createTelegramBotClient({ http, botToken: TOKEN }).deleteWebhook()).toEqual({ outcome: 'ok', value: undefined });
        expect(JSON.parse(sent[0]!.body!)).toEqual({ drop_pending_updates: false });
    });

    it('a refused token (401) is `refused`, a lost answer is `unknown`', async () => {
        expect(await createTelegramBotClient({ http: scripted(json(401, { ok: false, error_code: 401 })).http, botToken: TOKEN }).getMe()).toEqual({ outcome: 'refused' });
        expect(await createTelegramBotClient({ http: scripted(new Error('x')).http, botToken: TOKEN }).getMe()).toEqual({ outcome: 'unknown' });
    });
});

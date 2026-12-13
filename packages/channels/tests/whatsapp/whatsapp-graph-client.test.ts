// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/** The Graph client: what it sends, and how every answer — or none — becomes an outcome the runtime can settle a directive with. */
import type { EgressHttp, EgressHttpRequest, EgressHttpResponse } from '@zarel-ai/egress-http';
import { createWhatsAppGraphClient } from '../../src/infrastructure/whatsapp/whatsapp-graph-client';
import type { WhatsAppGraphClient } from '../../src/infrastructure/whatsapp/whatsapp-adapter';

const ACCESS_TOKEN = 'EAAGm0PX4ZCpsBAKtestaccesstoken';
const DIRECTIVE = '0b9f6a8e-7c5d-4a4e-9a55-1d2f3c4b5a69';

function scripted(answer: EgressHttpResponse | Error): { http: EgressHttp; sent: EgressHttpRequest[] } {
    const sent: EgressHttpRequest[] = [];
    return {
        sent,
        http: { send: async (request: EgressHttpRequest): Promise<EgressHttpResponse> => { sent.push(request); if (answer instanceof Error) throw answer; return answer; } },
    };
}
const json = (status: number, body: unknown): EgressHttpResponse => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const client = (http: EgressHttp, baseUrl = 'https://graph.facebook.com/v23.0'): WhatsAppGraphClient =>
    createWhatsAppGraphClient({ http, baseUrl, phoneNumberId: '1055', wabaId: '2077', accessToken: ACCESS_TOKEN });

describe('sendText', () => {
    it('posts the text to the recipient user id under the access token, with the directive id as callback data', async () => {
        const { http, sent } = scripted(json(200, { messages: [{ id: 'wamid.ABC' }] }));
        expect(await client(http).sendText({ userId: 'US.13491208655302741918' }, 'Hola', DIRECTIVE)).toEqual({ outcome: 'accepted', messageId: 'wamid.ABC' });
        expect(sent).toHaveLength(1);
        expect(sent[0]!.method).toBe('POST');
        expect(sent[0]!.url).toBe('https://graph.facebook.com/v23.0/1055/messages');
        expect(sent[0]!.headers['authorization']).toBe(`Bearer ${ACCESS_TOKEN}`);
        expect(sent[0]!.headers['content-type']).toBe('application/json');
        const body = JSON.parse(sent[0]!.body!);
        expect(body).toEqual({
            messaging_product: 'whatsapp',
            recipient: 'US.13491208655302741918',
            type: 'text',
            text: { body: 'Hola' },
            biz_opaque_callback_data: DIRECTIVE,
        });
        expect(body).not.toHaveProperty('to');
    });

    it('tolerates a trailing slash on the injected base url', async () => {
        const { http, sent } = scripted(json(200, { messages: [{ id: 'w' }] }));
        await client(http, 'http://127.0.0.1:9999/').sendText({ userId: 'US.1' }, 'x', DIRECTIVE);
        expect(sent[0]!.url).toBe('http://127.0.0.1:9999/1055/messages');
    });

    it.each([400, 401, 403, 404])('an answer of %i is a refusal: the API will not deliver this', async (status) => {
        const { http } = scripted(json(status, { error: { message: 'x', code: 100 } }));
        expect(await client(http).sendText({ userId: 'US.1' }, 'x', DIRECTIVE)).toEqual({ outcome: 'refused' });
    });

    it.each([429, 500, 502, 503])('an answer of %i is unknown: the message may have been taken', async (status) => {
        const { http } = scripted(json(status, { error: {} }));
        expect(await client(http).sendText({ userId: 'US.1' }, 'x', DIRECTIVE)).toEqual({ outcome: 'unknown' });
    });

    it('no answer at all is unknown, never a refusal', async () => {
        const { http } = scripted(new Error('socket hang up'));
        expect(await client(http).sendText({ userId: 'US.1' }, 'x', DIRECTIVE)).toEqual({ outcome: 'unknown' });
    });

    it.each([
        ['a body that is not JSON', { status: 200, headers: {}, body: '<html>' }],
        ['a 200 with no messages', json(200, {})],
        ['a 200 with an empty message list', json(200, { messages: [] })],
        ['a 200 whose message id is not a string', json(200, { messages: [{ id: 7 }] })],
    ])('%s is unknown', async (_name, answer) => {
        const { http } = scripted(answer);
        expect(await client(http).sendText({ userId: 'US.1' }, 'x', DIRECTIVE)).toEqual({ outcome: 'unknown' });
    });

    it('no value it returns holds the access token', async () => {
        const { http } = scripted(new Error(`connect to graph with ${ACCESS_TOKEN} failed`));
        expect(JSON.stringify(await client(http).sendText({ userId: 'US.1' }, 'x', DIRECTIVE))).not.toContain(ACCESS_TOKEN);
    });
});

describe('construction', () => {
    it.each([['an access token with a control character', 'abc\r\nX: y'], ['an empty access token', '']])('%s is refused before any request', (_name, accessToken) => {
        const { http } = scripted(json(200, {}));
        expect(() => createWhatsAppGraphClient({ http, baseUrl: 'https://graph.facebook.com/v23.0', phoneNumberId: '1055', wabaId: '2077', accessToken })).toThrow();
    });
    it('a phone number id that is not digits is refused (it goes in a URL path)', () => {
        const { http } = scripted(json(200, {}));
        expect(() => createWhatsAppGraphClient({ http, baseUrl: 'https://graph.facebook.com/v23.0', phoneNumberId: '1/../x', wabaId: '2077', accessToken: ACCESS_TOKEN })).toThrow();
    });
});

describe('sendText to a phone', () => {
    it('addresses the number as `to`, with no `recipient`', async () => {
        const { http, sent } = scripted(json(200, { messages: [{ id: 'wamid.P' }] }));
        await client(http).sendText({ phone: '+5491155550000' }, 'Hola', DIRECTIVE);
        const body = JSON.parse(sent[0]!.body!);
        expect(body.to).toBe('+5491155550000');
        expect(body).not.toHaveProperty('recipient');
    });
});

describe('sendTemplate', () => {
    it('posts the template by name and language with each parameter under its name, and the directive id as callback data', async () => {
        const { http, sent } = scripted(json(200, { messages: [{ id: 'wamid.T' }] }));
        const out = await client(http).sendTemplate({ phone: '+5491155550000' }, { name: 'recordatorio_pago_v2', language: 'es_AR', parameters: [{ name: 'monto', value: '10' }] }, DIRECTIVE);
        expect(out).toEqual({ outcome: 'accepted', messageId: 'wamid.T' });
        expect(sent[0]!.url).toBe('https://graph.facebook.com/v23.0/1055/messages');
        expect(JSON.parse(sent[0]!.body!)).toEqual({
            messaging_product: 'whatsapp',
            to: '+5491155550000',
            type: 'template',
            template: { name: 'recordatorio_pago_v2', language: { code: 'es_AR' }, components: [{ type: 'body', parameters: [{ type: 'text', parameter_name: 'monto', text: '10' }] }] },
            biz_opaque_callback_data: DIRECTIVE,
        });
    });

    it('sends no components for a template with no variable, and classifies answers as a text send does', async () => {
        const { http, sent } = scripted(json(400, { error: {} }));
        expect(await client(http).sendTemplate({ userId: 'US.1' }, { name: 'n_v1', language: 'es', parameters: [] }, DIRECTIVE)).toEqual({ outcome: 'refused' });
        expect(JSON.parse(sent[0]!.body!).template.components).toEqual([]);
        expect(await client(scripted(json(503, {})).http).sendTemplate({ userId: 'US.1' }, { name: 'n_v1', language: 'es', parameters: [] }, DIRECTIVE)).toEqual({ outcome: 'unknown' });
    });
});

describe('submitTemplate', () => {
    const template = { name: 'recordatorio_pago_v2', language: 'es_AR', category: 'utility' as const, body: 'Hola {{monto}}', variables: [{ name: 'monto', example: '10' }] };

    it('posts the contract\'s text to the account with named parameters and an example for each, and reads the state and id from the answer', async () => {
        const { http, sent } = scripted(json(200, { id: '555', status: 'PENDING', category: 'UTILITY' }));
        expect(await client(http).submitTemplate(template)).toEqual({ outcome: 'known', status: 'pending', providerTemplateId: '555' });
        expect(sent[0]!.url).toBe('https://graph.facebook.com/v23.0/2077/message_templates');
        expect(JSON.parse(sent[0]!.body!)).toEqual({
            name: 'recordatorio_pago_v2', language: 'es_AR', category: 'UTILITY', parameter_format: 'NAMED',
            components: [{ type: 'BODY', text: 'Hola {{monto}}', example: { body_text_named_params: [{ param_name: 'monto', example: '10' }] } }],
        });
    });

    it('classifies a refusal, an unreadable answer and a failure', async () => {
        expect(await client(scripted(json(400, {})).http).submitTemplate(template)).toEqual({ outcome: 'refused' });
        expect(await client(scripted(json(200, { nothing: true })).http).submitTemplate(template)).toEqual({ outcome: 'unknown' });
        expect(await client(scripted(new Error('reset')).http).submitTemplate(template)).toEqual({ outcome: 'unknown' });
    });
});

describe('templateStatus', () => {
    it.each([['APPROVED', 'approved'], ['PAUSED', 'paused'], ['REJECTED', 'rejected'], ['DISABLED', 'rejected'], ['IN_APPEAL', 'pending']])('reads %s as %s', async (provider, status) => {
        const { http, sent } = scripted(json(200, { data: [{ id: '9', name: 'n_v1', status: provider }] }));
        expect(await client(http).templateStatus('n_v1', 'es')).toEqual({ outcome: 'known', status, providerTemplateId: '9' });
        expect(sent[0]!.method).toBe('GET');
        expect(sent[0]!.url).toContain('/2077/message_templates?');
        expect(sent[0]!.url).toContain('name=n_v1');
    });

    it('an empty list is a template the provider does not hold', async () => {
        expect(await client(scripted(json(200, { data: [] })).http).templateStatus('n_v1', 'es')).toEqual({ outcome: 'unknown_template' });
    });
});

describe('a template call the credential fails is no verdict on the template', () => {
    const template = { name: 'n_v1', language: 'es', category: 'utility' as const, body: 'Hola', variables: [] };
    it.each([401, 403])('an answer of %d is unknown for a submission and a status read, so the pass is tried again and nothing is marked rejected', async (status) => {
        expect(await client(scripted(json(status, {})).http).submitTemplate(template)).toEqual({ outcome: 'unknown' });
        expect(await client(scripted(json(status, {})).http).templateStatus('n_v1', 'es')).toEqual({ outcome: 'unknown' });
    });
});

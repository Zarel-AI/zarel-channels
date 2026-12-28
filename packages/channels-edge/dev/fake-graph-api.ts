// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The dev composition's WhatsApp Graph API (`docs/policies/channels.md` §10): the edge's provider transport answered in process, as
 * `FakeBotApi` answers Telegram's. It answers a `messages` send with a `wamid`, records what was sent (with the access token it was sent
 * under, and the callback data the edge set) so a drive can read it, approves every template it is asked to take, and moves nothing to Meta. It lives in `dev/`, never in `src/`.
 */

import type { EgressHttp, EgressHttpRequest, EgressHttpResponse } from '@zarel-ai/egress-http';

export interface FakeGraphCall {
    readonly phoneNumberId: string;
    readonly authorization: string;
    readonly payload: unknown;
}

export class FakeGraphApi implements EgressHttp {
    readonly calls: FakeGraphCall[] = [];
    private readonly templates = new Map<string, { readonly id: string; readonly status: 'APPROVED' }>();
    private next = 1;

    /** Whether `url` is a Graph API URL: the one test the composition's router asks. */
    static handles(url: string): boolean {
        return /^https:\/\/graph\.facebook\.com\/v[0-9.]+\//.test(url);
    }

    async send(request: EgressHttpRequest): Promise<EgressHttpResponse> {
        if (/^https:\/\/graph\.facebook\.com\/v[0-9.]+\/[0-9]+\/message_templates(?:\?|$)/.test(request.url)) return this.template(request);
        const match = /^https:\/\/graph\.facebook\.com\/v[0-9.]+\/([0-9]+)\/messages$/.exec(request.url);
        if (match === null || request.method !== 'POST') return answer(404, { error: { message: 'Unknown path', code: 100 } });
        this.calls.push({ phoneNumberId: match[1] ?? '', authorization: request.headers['authorization'] ?? '', payload: request.body === undefined ? null : JSON.parse(request.body) as unknown });
        return answer(200, { messaging_product: 'whatsapp', messages: [{ id: `wamid.FAKE${this.next++}` }] });
    }

    /** A template submitted is approved at once, which Meta takes minutes to a day to do, and is found by its name and language afterwards. */
    private template(request: EgressHttpRequest): EgressHttpResponse {
        const asked = request.method === 'POST'
            ? JSON.parse(request.body ?? '{}') as { name?: string; language?: string }
            : Object.fromEntries(new URL(request.url).searchParams) as { name?: string; language?: string };
        const key = `${asked.name ?? ''}/${asked.language ?? ''}`;
        if (request.method === 'POST') this.templates.set(key, { id: String(1000 + this.templates.size), status: 'APPROVED' });
        const held = this.templates.get(key);
        return answer(200, request.method === 'POST' ? held : { data: held === undefined ? [] : [{ ...held, ...asked }] });
    }
}

function answer(status: number, body: unknown): EgressHttpResponse {
    return { status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

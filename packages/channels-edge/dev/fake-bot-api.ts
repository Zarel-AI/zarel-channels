// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The dev composition's Telegram Bot API (`docs/policies/channels.md` §10): the edge's provider transport answered in process, as the payments
 * edge's is answered by the fake provider. It answers `setWebhook`, and `sendMessage` with a message id, and records what was sent so a drive
 * can read it. It moves nothing to Telegram and lives in `dev/`, never in `src/`.
 */

import type { EgressHttp, EgressHttpRequest, EgressHttpResponse } from '@zarel-ai/egress-http';

export interface FakeBotCall {
    readonly method: string;
    readonly botToken: string;
    readonly payload: unknown;
}

export class FakeBotApi implements EgressHttp {
    readonly calls: FakeBotCall[] = [];
    private nextMessageId = 1;

    async send(request: EgressHttpRequest): Promise<EgressHttpResponse> {
        const match = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/([A-Za-z]+)$/.exec(request.url);
        if (match === null) return answer(404, { ok: false, error_code: 404, description: 'Not Found' });
        const [, botToken = '', method = ''] = match;
        this.calls.push({ method, botToken, payload: request.body === undefined ? null : JSON.parse(request.body) as unknown });
        if (method === 'setWebhook') return answer(200, { ok: true, result: true });
        if (method === 'sendMessage') return answer(200, { ok: true, result: { message_id: this.nextMessageId++ } });
        return answer(404, { ok: false, error_code: 404, description: 'Not Found' });
    }
}

function answer(status: number, body: unknown): EgressHttpResponse {
    return { status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

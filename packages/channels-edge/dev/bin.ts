// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The dev composition's entry point (`docs/policies/channels.md` §10): the production edge, `main` of `../dist/index.js`, with the provider
 * transport answered in process by the fake Bot API and the fake Graph API — the dev egress proxy allows no in-network target, so nothing provider-shaped is reachable —
 * and a control listener that drives what Telegram does (`./control.ts`). It lives outside `src/`, is built into `dist-dev/` by
 * `npm run build:dev`, and holds no real provider call.
 */

import type { EgressHttp } from '@zarel-ai/egress-http';
import { loadChannelsEdgeConfig, logBootFailure, main } from '../dist/index.js';
import { controlServer } from './control.js';
import { FakeBotApi } from './fake-bot-api.js';
import { FakeGraphApi } from './fake-graph-api.js';

const controlPort = Number(process.env.CHANNELS_EDGE_DEV_CONTROL_PORT ?? 3023);
const bot = new FakeBotApi();
const graph = new FakeGraphApi();
/** Each provider's calls are answered by its own stand-in. */
const http: EgressHttp = { send: async (request) => await (FakeGraphApi.handles(request.url) ? graph : bot).send(request) };

main(process.env, http)
    .then(() => { controlServer({ bot, graph, webhookOrigin: `http://127.0.0.1:${loadChannelsEdgeConfig(process.env).webhookPort}` }).listen(controlPort); })
    .catch((error: unknown) => {
        logBootFailure(error);
        process.exit(1);
    });

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * @zarel-ai/channels-edge — the channels edge process. It reaches the platform through the SDK and the provider through the
 * installed transports and the egress proxy alone: no database, no key, no import of the private runtime.
 */
export { CustodyClient, CustodyRefusedError } from './custody-client.js';
export type { BotRegistration, CredentialSettings, CustodyRefusal, EdgeScope, SendCredential, WebhookCredential } from './custody-client.js';
export { loadChannelsEdgeConfig } from './edge-config.js';
export type { ChannelsEdgeConfig } from './edge-config.js';
export { EDGE_LOG_EVENTS, EDGE_LOG_FIELDS, stdoutLog } from './edge-log.js';
export type { EdgeLog, EdgeLogEvent, EdgeLogFields } from './edge-log.js';
export { MAX_WEBHOOK_BODY_BYTES, composeEdge, webhookUrlOf } from './edge-runtime.js';
export type { ChannelClients, EdgeRuntime, EdgeRuntimeOptions } from './edge-runtime.js';
export { EDGE_TRANSPORTS } from './edge-transports.js';
export type { ChannelTransport, DeliveryVerdict, TransportContext } from './transport.js';
export { logBootFailure } from './boot-failure.js';
export { main } from './main.js';

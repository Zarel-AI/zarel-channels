// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The channels edge's one log chokepoint (QI-005): an event NAME from a closed list and fields from a closed list, each a bounded
 * token. Nothing a person or a provider sent is ever a field: no message, no user id, no update, no token, no secret — only what
 * happened, to which channel, and the class name of a fault.
 */

import { causeOf, edgeLogger } from '@zarel-ai/edge-kit';

export const EDGE_LOG_EVENTS = [
    'delivery_fault', 'template_sync_fault', 'discovery_fault', 'registration_fault', 'registered',
    'webhook_refused', 'webhook_fault', 'webhook_taken', 'webhook_verified', 'edge_started', 'edge_boot_failed',
] as const;
export type EdgeLogEvent = (typeof EDGE_LOG_EVENTS)[number];

export const EDGE_LOG_FIELDS = ['channel', 'directive', 'at', 'reason', 'cause', 'status', 'variable'] as const;
export type EdgeLogField = (typeof EDGE_LOG_FIELDS)[number];

export type EdgeLogFields = { readonly [K in EdgeLogField]?: string | number };
export type EdgeLog = (event: EdgeLogEvent, fields?: EdgeLogFields) => void;

const logger = edgeLogger(EDGE_LOG_EVENTS, EDGE_LOG_FIELDS);

/** The log of the running process: one line per event on stdout. */
export const stdoutLog: EdgeLog = logger.stdoutLog;

export { causeOf };

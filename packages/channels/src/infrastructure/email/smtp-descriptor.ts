// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The SMTP transport descriptor (ADR-0148 D6) — the physics of email delivery. It carries
 * deliveries only: email is not a conversation channel here, so a channel naming it is refused at
 * publish. It imports only `@zarel-ai/channel-port` and reaches a composition root through
 * `INSTALLED_TRANSPORTS`, never by name.
 */
import { TransportDescriptorSchema, EMAIL_NAMESPACE, type TransportDescriptor } from '@zarel-ai/channel-port';

export const SMTP_DESCRIPTOR: TransportDescriptor = TransportDescriptorSchema.parse({
    transport: 'smtp',
    namespace: EMAIL_NAMESPACE,
    delivery_constraint_class: 'deliverability',
    initiation: { kind: 'any' },
    reachable_by: ['email'],
    template_fields: [],
    attestation: ['runtime'],
    message_id_shape: 'address_shaped',
    egress_mode: 'directive',
    default_audience: 'human',
    carries: ['delivery'],
    delivery_kind: 'email',
    version: 1,
});

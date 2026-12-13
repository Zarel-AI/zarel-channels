// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The tenant's own SMTP sender (`docs/policies/channels.md` §2 and §9): the transport physics of a tenant that brings
 * its sending provider's SMTP relay (SendGrid, Mailgun, Amazon SES, Postmark, Brevo, Resend...) as it brings its Telegram bot.
 * It carries NOTIFICATIONS: the tenant's messages out, none in. It is not the deployment's identity-only `smtp` transport, which
 * `ZAREL_SMTP_*` configures and which carries every tenant's codes and notices and no business message.
 *
 * Imports only `@zarel-ai/channel-port`, and reaches a composition root through `INSTALLED_TRANSPORTS`, never by name.
 */
import { TransportDescriptorSchema, EMAIL_NAMESPACE, type TransportDescriptor } from '@zarel-ai/channel-port';

/** A host name, as a relay publishes it. */
export const SMTP_HOST_FORM = '^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$';
/** A TCP port. */
export const SMTP_PORT_FORM = '^[0-9]{1,5}$';
/** The envelope sender and the From address. */
export const SMTP_FROM_FORM = '^[^\\s@<>]{1,64}@[^\\s@<>]{1,255}$';

export const SMTP_RELAY_DESCRIPTOR: TransportDescriptor = TransportDescriptorSchema.parse({
    transport: 'smtp-relay',
    namespace: EMAIL_NAMESPACE,
    // Accepted by the relay is all SMTP reports: the message may still bounce.
    delivery_constraint_class: 'deliverability',
    initiation: { kind: 'any' },
    reachable_by: ['email'],
    template_fields: [],
    attestation: ['runtime'],
    message_id_shape: 'address_shaped',
    egress_mode: 'directive',
    default_audience: 'human',
    carries: ['notification'],
    // The relay's password is the token (answered masked); the rest is sealed beside it. No verifier: it receives nothing.
    credential: [
        { field: 'password', role: 'token' },
        { field: 'host', role: 'setting', form: SMTP_HOST_FORM },
        { field: 'port', role: 'setting', form: SMTP_PORT_FORM },
        { field: 'user', role: 'setting' },
        { field: 'from', role: 'setting', form: SMTP_FROM_FORM },
    ],
    version: 1,
});

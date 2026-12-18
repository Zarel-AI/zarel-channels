// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The WhatsApp Cloud API transport descriptor (ADR-0133 D2) — the transport PHYSICS the
 * adapter ships as code. It imports ONLY `@zarel-ai/channel-port` (never `@zarel-ai/sdk` or the
 * edge adapter), and it reaches a composition root only through `INSTALLED_TRANSPORTS`
 * (`./installed-transports.ts`), which is assembled into the unified `resolveTransport`
 * (built-in ∪ adapter) at the root: the runtime never names it. It replaced the per-tenant
 * `channels/transports` registry row (SC-004: adding an adapter = its package and one line in
 * the installed set, zero runtime change).
 */
import { TransportDescriptorSchema, WHATSAPP_USER_ID_NAMESPACE, type TransportDescriptor } from '@zarel-ai/channel-port';
import { WHATSAPP_TEMPLATE_CATEGORIES } from './infrastructure/whatsapp/whatsapp-template-categories.js';
import { ACCESS_TOKEN_FORM, PHONE_NUMBER_ID_FORM, WABA_ID_FORM } from './infrastructure/whatsapp/whatsapp-graph-client.js';

export const WHATSAPP_CLOUD_DESCRIPTOR: TransportDescriptor = TransportDescriptorSchema.parse({
    transport: 'whatsapp-cloud',
    // A party is keyed by the business-scoped user ID Meta always sends, never the phone it may withhold.
    namespace: WHATSAPP_USER_ID_NAMESPACE,
    delivery_constraint_class: 'windowed_template',
    // Freeform within 24 hours of the party's last message, an approved template outside it.
    initiation: { kind: 'windowed_template', window_hours: 24 },
    reachable_by: ['phone'],
    // Meta files a template under a category, and takes it under no other.
    template_fields: [{ field: 'category', values: [...WHATSAPP_TEMPLATE_CATEGORIES] }],
    // The country of the number, when the adapter knows it (a business-scoped user ID alone says none).
    locale_hint: 'country',
    attestation: ['channel_provider', 'runtime'],
    message_id_shape: 'opaque',
    egress_mode: 'directive',
    default_audience: 'human',
    // It ships no delivery adapter yet: a WhatsApp recovery method is its own spec (ADR-0148 phase 3, NG-002).
    carries: ['conversation'],
    // The tenant's own Meta app: the access token that sends, the app secret that signs every delivery (X-Hub-Signature-256),
    // the id of the WhatsApp number it sends from, the id of its WhatsApp Business Account, and the token Meta presents when the webhook address is verified.
    credential: [
        { field: 'access_token', role: 'token', form: ACCESS_TOKEN_FORM },
        { field: 'app_secret', role: 'verifier' },
        { field: 'phone_number_id', role: 'setting', form: PHONE_NUMBER_ID_FORM },
        // The account that owns the templates: the adapter submits each template of the contract to it and reads its approval from it.
        { field: 'waba_id', role: 'setting', form: WABA_ID_FORM },
        // A secret: whoever knows it completes Meta's verification of the tenant's webhook address.
        { field: 'verify_token', role: 'handshake_verifier' },
    ],
    version: 1,
});

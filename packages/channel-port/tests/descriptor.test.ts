// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0148 D6 — a transport declares what it carries, and names the recovery method kind it delivers
 * exactly when it carries deliveries.
 */
import { describe, it, expect } from '@jest/globals';
import { CredentialFieldRoleSchema, TransportDescriptorSchema, UNDELIVERED_REASONS, WEB_SESSION_DESCRIPTOR, PRINCIPAL_DIRECT_DESCRIPTOR, credentialRoleIsSecret } from '../src/index';

const BASE = {
    transport: 'probe', namespace: 'email', delivery_constraint_class: 'deliverability', initiation: { kind: 'any' }, reachable_by: [], template_fields: [], attestation: ['runtime'],
    message_id_shape: 'opaque', egress_mode: 'directive', default_audience: 'human', version: 1,
};

describe('TransportDescriptor.carries', () => {
    it('is required and never empty', () => {
        expect(TransportDescriptorSchema.safeParse(BASE).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...BASE, carries: [] }).success).toBe(false);
    });

    it('a delivery transport names its kind; a conversation-only one names none', () => {
        expect(TransportDescriptorSchema.safeParse({ ...BASE, carries: ['delivery'], delivery_kind: 'email' }).success).toBe(true);
        expect(TransportDescriptorSchema.safeParse({ ...BASE, carries: ['delivery'] }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...BASE, carries: ['conversation'], delivery_kind: 'email' }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...BASE, carries: ['conversation', 'delivery'], delivery_kind: 'whatsapp' }).success).toBe(true);
    });

    it('refuses a carriage listed twice', () => {
        expect(TransportDescriptorSchema.safeParse({ ...BASE, carries: ['conversation', 'conversation'] }).success).toBe(false);
    });

    it('the built-in surfaces carry conversations only', () => {
        expect(WEB_SESSION_DESCRIPTOR.carries).toEqual(['conversation']);
        expect(PRINCIPAL_DIRECT_DESCRIPTOR.carries).toEqual(['conversation']);
    });
});

describe('TransportDescriptor.credential: what a tenant connects a provider with', () => {
    const CONV = { ...BASE, carries: ['conversation'] };
    const TOKEN = { field: 'bot_token', role: 'token' };
    const GENERATED = { field: 'webhook_secret', role: 'generated_verifier' };

    it('is optional: a transport the tenant connects nothing to declares none', () => {
        expect(TransportDescriptorSchema.safeParse(CONV).success).toBe(true);
    });

    it('declares exactly one token and exactly one verifier, supplied or generated', () => {
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: [TOKEN, GENERATED] }).success).toBe(true);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: [TOKEN, { field: 'app_secret', role: 'verifier' }, { field: 'phone_number_id', role: 'setting' }] }).success).toBe(true);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: [{ ...TOKEN, form: '^[0-9]+$' }, GENERATED] }).success).toBe(true);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: [{ ...TOKEN, form: '(' }, GENERATED] }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: [TOKEN] }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: [GENERATED] }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: [TOKEN, { field: 'access_token', role: 'token' }, GENERATED] }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: [TOKEN, GENERATED, { field: 'app_secret', role: 'verifier' }] }).success).toBe(false);
    });

    it('names each field once, in the wire\'s own form', () => {
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: [TOKEN, GENERATED, { field: 'bot_token', role: 'setting' }] }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: [{ field: 'Bot-Token', role: 'token' }, GENERATED] }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: [TOKEN, GENERATED, { field: 'x', role: 'other' }] }).success).toBe(false);
    });

    it('declares at most one handshake verifier, and only when the transport receives deliveries', () => {
        const HANDSHAKE = { field: 'verify_token', role: 'handshake_verifier' };
        const META = [TOKEN, { field: 'app_secret', role: 'verifier' }, HANDSHAKE];
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: META }).success).toBe(true);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: [...META, { field: 'other_token', role: 'handshake_verifier' }] }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...BASE, carries: ['notification'], credential: [{ field: 'password', role: 'token' }, HANDSHAKE] }).success).toBe(false);
    });

    it('every role but a setting is a secret: asked without showing it, sealed, and never answered back', () => {
        expect(CredentialFieldRoleSchema.options.filter((role) => credentialRoleIsSecret(role))).toEqual(['token', 'verifier', 'generated_verifier', 'handshake_verifier']);
        expect(credentialRoleIsSecret('setting')).toBe(false);
    });

    it('a transport that carries no conversation declares none', () => {
        expect(TransportDescriptorSchema.safeParse({ ...BASE, carries: ['delivery'], delivery_kind: 'email', credential: [TOKEN, GENERATED] }).success).toBe(false);
    });
});

describe('TransportDescriptor.initiation', () => {
    const CONV = { ...BASE, carries: ['conversation'] };

    it('is required', () => {
        const { initiation: _omitted, ...without } = CONV;
        expect(TransportDescriptorSchema.safeParse(without).success).toBe(false);
    });

    it('is one of three closed kinds, and a window is whole hours', () => {
        for (const initiation of [{ kind: 'any' }, { kind: 'prior_contact' }]) {
            expect(TransportDescriptorSchema.safeParse({ ...CONV, initiation }).success).toBe(true);
        }
        const windowed = { ...CONV, delivery_constraint_class: 'windowed_template' };
        expect(TransportDescriptorSchema.safeParse({ ...windowed, initiation: { kind: 'windowed_template', window_hours: 24 } }).success).toBe(true);
        expect(TransportDescriptorSchema.safeParse({ ...windowed, initiation: { kind: 'windowed_template' } }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...windowed, initiation: { kind: 'windowed_template', window_hours: 0 } }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, initiation: { kind: 'anyone' } }).success).toBe(false);
    });

    it('a windowed initiation and a windowed delivery constraint are declared together or not at all', () => {
        expect(TransportDescriptorSchema.safeParse({ ...CONV, initiation: { kind: 'windowed_template', window_hours: 24 } }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, delivery_constraint_class: 'windowed_template' }).success).toBe(false);
    });

    it('declares the address forms it reaches a person by, and refuses a form it does not know', () => {
        expect(TransportDescriptorSchema.safeParse({ ...CONV, reachable_by: ['phone', 'email'] }).success).toBe(true);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, reachable_by: ['fax'] }).success).toBe(false);
        const { reachable_by: _omitted, ...without } = CONV;
        expect(TransportDescriptorSchema.safeParse(without).success).toBe(false);
    });

    it('declares the template fields its provider requires, closed and required', () => {
        expect(TransportDescriptorSchema.safeParse({ ...CONV, template_fields: [{ field: 'category', values: ['one', 'two'] }] }).success).toBe(true);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, template_fields: [{ field: 'footer', values: ['one'] }] }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, template_fields: [{ field: 'category', values: [] }] }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...CONV, template_fields: [{ field: 'category', values: ['a'] }, { field: 'category', values: ['b'] }] }).success).toBe(false);
        const { template_fields: _omitted, ...without } = CONV;
        expect(TransportDescriptorSchema.safeParse(without).success).toBe(false);
    });
});

describe('a notification transport', () => {
    const CONV = { ...BASE, carries: ['conversation'] };
    const NOTIFY = { ...BASE, carries: ['notification'], credential: [{ field: 'password', role: 'token' }, { field: 'host', role: 'setting' }] };
    it('carries notifications alone, declares a credential and no verifier', () => {
        expect(TransportDescriptorSchema.safeParse(NOTIFY).success).toBe(true);
        expect(TransportDescriptorSchema.safeParse({ ...NOTIFY, carries: ['notification', 'conversation'] }).success).toBe(false);
        expect(TransportDescriptorSchema.safeParse({ ...NOTIFY, credential: [...NOTIFY.credential, { field: 'secret', role: 'verifier' }] }).success).toBe(false);
    });
    it('a conversation transport still declares exactly one verifier', () => {
        expect(TransportDescriptorSchema.safeParse({ ...CONV, credential: NOTIFY.credential }).success).toBe(false);
    });
});

describe('UNDELIVERED_REASONS', () => {
    it('is the closed vocabulary of why a message did not leave', () => {
        expect([...UNDELIVERED_REASONS]).toEqual(['outside_window', 'no_prior_contact', 'template_not_approved', 'recipient_unknown', 'provider_refused', 'cap_reached', 'record_gone']);
    });
});

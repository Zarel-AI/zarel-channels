// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * An approver is told on a channel where they could decide: a transport says whether a message on it carries the
 * actions a person presses, and an approver's notice is a cause of a send of its own, named in the egress evidence by
 * its request and phase.
 */
import { describe, it, expect } from '@jest/globals';
import {
    ApprovalActionTokenSchema, ApprovalNoticeActionSchema, ChannelEgressAuditSchema, DirectiveCorrelationSchema, TransportDescriptorSchema, carriesActions, fitText,
} from '../src/index';

const BASE = {
    transport: 'probe', namespace: 'email', delivery_constraint_class: 'none', initiation: { kind: 'prior_contact' }, reachable_by: [], template_fields: [], attestation: ['runtime'],
    message_id_shape: 'opaque', egress_mode: 'directive', default_audience: 'human', version: 1,
};
const REQUEST = '6f1c2a9e-3b4d-4c8e-9a7f-0e1d2c3b4a59';
const PARTY = 'a'.repeat(64);
const CONTENT = 'b'.repeat(64);

describe('a transport declares the actions its messages carry', () => {
    it('a conversation transport may declare buttons with the bytes their data holds', () => {
        const parsed = TransportDescriptorSchema.parse({ ...BASE, carries: ['conversation'], actions: { kind: 'buttons', max_data_bytes: 64 }, max_text_length: 4096 });
        expect(carriesActions(parsed)).toBe(true);
    });

    it('a transport that carries actions declares the longest text a message carries: a notice is cut to fit it', () => {
        expect(TransportDescriptorSchema.safeParse({ ...BASE, carries: ['conversation'], actions: { kind: 'buttons', max_data_bytes: 64 } }).success).toBe(false);
    });

    it('a transport that declares none carries none', () => {
        expect(carriesActions(TransportDescriptorSchema.parse({ ...BASE, carries: ['conversation'] }))).toBe(false);
    });

    it('a transport that carries no conversation carries no action: a press comes back from the party it was sent to', () => {
        expect(TransportDescriptorSchema.safeParse({ ...BASE, carries: ['delivery'], delivery_kind: 'email', actions: { kind: 'buttons', max_data_bytes: 64 }, max_text_length: 4096 }).success).toBe(false);
    });
});

describe('a text is cut to fit a message, keeping its tail whole', () => {
    it('leaves a text that fits as it is', () => {
        expect(fitText('head', '\ntail', 20)).toBe('head\ntail');
    });

    it('cuts the head and marks the cut, keeping the tail whole, to exactly the length a message holds', () => {
        const fitted = fitText('x'.repeat(100), '\nthe link', 30);
        expect(fitted).toBe(`${'x'.repeat(20)}…\nthe link`);
        expect(fitted.length).toBe(30);
    });

    it('never splits a character a surrogate pair spells', () => {
        const fitted = fitText('😀'.repeat(10), '!', 6);
        expect(fitText('😀'.repeat(10), '!', 7)).toBe('😀😀…!');
        expect(fitted).toBe('😀😀…!');
    });

    it('keeps only the tail when even the mark does not fit beside it', () => {
        expect(fitText('head', 'tail', 4)).toBe('tail');
    });
});

describe('an action token is opaque and fits a button', () => {
    it('is 22 base64url characters', () => {
        expect(ApprovalActionTokenSchema.safeParse('AAAAAAAAAAAAAAAAAAAAAA').success).toBe(true);
        expect(ApprovalActionTokenSchema.safeParse('approve').success).toBe(false);
        expect(ApprovalNoticeActionSchema.safeParse({ verdict: 'approved', label: 'Approve', data: 'AAAAAAAAAAAAAAAAAAAAAA' }).success).toBe(true);
        expect(ApprovalNoticeActionSchema.safeParse({ verdict: 'maybe', label: 'x', data: 'AAAAAAAAAAAAAAAAAAAAAA' }).success).toBe(false);
    });
});

describe('an approver\'s notice is a cause of its own', () => {
    const egress = {
        event_type: 'channel.egress', channel_name: 'tg', correlation_id: 'd1', recipient_ref: PARTY, runtime_timestamp: '2026-12-18T00:00:00Z',
        content_ref: CONTENT, delivery_mode: 'freeform', send_result_status: 'accepted', attested_by: 'runtime',
    };

    it('a directive answers for the request a notice is about', () => {
        expect(DirectiveCorrelationSchema.safeParse({ approval_notice: { approval_request_id: REQUEST, phase: 'raised' } }).success).toBe(true);
        expect(DirectiveCorrelationSchema.safeParse({ approval_notice: { approval_request_id: REQUEST, phase: 'approved' } }).success).toBe(false);
    });

    it('its egress names the request and the phase, and no other cause', () => {
        expect(ChannelEgressAuditSchema.safeParse({ ...egress, approval_notice: { approval_request_id: REQUEST, phase: 'closed' } }).success).toBe(true);
        expect(ChannelEgressAuditSchema.safeParse({ ...egress, approval_notice: { approval_request_id: REQUEST, phase: 'raised' }, origin: { entity: 'e', record_id: '1', rule: 'r' } }).success).toBe(false);
        expect(ChannelEgressAuditSchema.safeParse(egress).success).toBe(false);
    });

    it('a reply still names its session and turn together, and a reaction its record', () => {
        expect(ChannelEgressAuditSchema.safeParse({ ...egress, session_key: 's', conversation_turn_seq: 1 }).success).toBe(true);
        expect(ChannelEgressAuditSchema.safeParse({ ...egress, session_key: 's' }).success).toBe(false);
        expect(ChannelEgressAuditSchema.safeParse({ ...egress, origin: { entity: 'e', record_id: '1', rule: 'r' } }).success).toBe(true);
    });
});

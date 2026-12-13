// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * Wire DTOs of the channel operations (mint / subscribe / fetch / sending / report /
 * provider-status) and the two metadata-only audit event shapes (ADR-0133 §B.4/§B.7).
 *
 * QI-001: every party-facing field embeds `PartyRefSchema` (64-hex), which
 * structurally refuses address-shaped values; free-string provider fields
 * additionally refuse E.164/email shapes. QI-004: the audit schemas carry NO
 * content field and `content_ref` is hash-shaped.
 */

import { z } from 'zod';
import { AttestedBySchema, LocaleHintKindSchema, UndeliveredReasonSchema } from './descriptor.js';
import { PartyRefSchema } from './party-ref.js';

export const ChannelNameSchema = z
    .string()
    .regex(/^[a-z][a-z0-9-]*$/)
    .brand<'ChannelName'>();

export const ContentRefSchema = z.string().regex(/^[0-9a-f]{64}$/);

const E164_SHAPE = /^\+?[0-9][0-9 ().-]{5,}$/;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A provider-supplied opaque id that must never smuggle an address (QI-001). */
export const NonAddressStringSchema = z
    .string()
    .min(1)
    .refine((v) => !E164_SHAPE.test(v) && !EMAIL_SHAPE.test(v), {
        message: 'address-shaped value refused (QI-001): hash it before it reaches the runtime',
    });

/**
 * Mint request — `.strict()` IS the QI-003 claim rejection: any role/privilege
 * key alongside party_ref fails validation before reaching the mint.
 */
export const MintRequestSchema = z
    .object({
        party_ref: PartyRefSchema,
    })
    .strict();

export const DeliveryModeSchema = z.enum(['freeform', 'template', 'deferred']);

/** The record and rule a reaction's message was sent because of: names, never an address. */
export const DirectiveOriginSchema = z.object({ entity: z.string().min(1), record_id: z.string().min(1), rule: z.string().min(1) }).strict();

/**
 * What a directive answers for: the turn of a session (a reply), or the record that a reaction's message was sent
 * because of. Never an address.
 */
export const DirectiveCorrelationSchema = z.union([
    z.object({ session_key: z.string().min(1), turn_seq: z.number().int().min(0) }).strict(),
    z.object({ origin: DirectiveOriginSchema }).strict(),
]);

export const DirectiveTemplateRefSchema = z
    .object({
        id: z.string().min(1),
        version: z.number().int().min(1),
        /** The locale the body was rendered in and the link of the locale chain that chose it: on the evidence of a send once its fetch was claimed. */
        locale: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/).max(8).optional(),
        locale_source: z.enum(['record', 'transport_hint', 'canonical']).optional(),
    })
    .strict();

/**
 * The provider's approval of a template version, as the runtime holds it (`runtime."channels/template_sync"`): what the
 * adapter reports and what a fetch answers. A version the provider was never asked about has no row and reads `pending`:
 * it is not approved.
 */
export const TemplateApprovalSchema = z.enum(['pending', 'approved', 'paused', 'rejected']);
export type TemplateApproval = z.infer<typeof TemplateApprovalSchema>;

/**
 * A template version's approval, in one locale, as the adapter reports it to the runtime: the provider holds one template per
 * `(version, locale)`, and its own id for it is opaque, never an address.
 */
export const TemplateApprovalReportSchema = z
    .object({
        locale: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/).max(8),
        status: TemplateApprovalSchema,
        provider_template_id: NonAddressStringSchema.optional(),
    })
    .strict();
export const LocaleHintQuerySchema = z
    .object({
        locale_hint_kind: LocaleHintKindSchema.optional(),
        locale_hint: z.string().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/).max(16).optional(),
    })
    .refine((q) => (q.locale_hint_kind === undefined) === (q.locale_hint === undefined), { message: 'a locale hint names its kind and its value together' });

/** Egress directive: `content_ref` ONLY, never the body (notify-then-fetch). */
export const DirectiveSchema = z
    .object({
        id: z.uuid(),
        channel_name: ChannelNameSchema,
        recipient_ref: PartyRefSchema,
        content_ref: ContentRefSchema,
        delivery_mode: DeliveryModeSchema,
        template: DirectiveTemplateRefSchema.optional(),
        correlation: DirectiveCorrelationSchema,
        deadline_at: z.string().min(1).optional(),
    })
    .strict();
export type Directive = z.infer<typeof DirectiveSchema>;

/**
 * What a send established. `accepted` and `deferred` are the provider's answers, `failed` is the
 * provider refusing it, and `unknown` is a send that left and got no answer that said whether the
 * provider has it — never retried, resolved only by the provider's own status.
 */
export const SendResultStatusSchema = z.enum(['accepted', 'failed', 'deferred', 'unknown']);
export type SendResultStatus = z.infer<typeof SendResultStatusSchema>;

const SendResultShape = z
    .object({
        status: SendResultStatusSchema,
        provider_message_id: NonAddressStringSchema.optional(),
        attested_by: AttestedBySchema,
        /** Why nothing left: one of the closed outcome vocabulary, and only on a send the provider or the adapter refused. */
        reason: UndeliveredReasonSchema.optional(),
    })
    .strict();
const onlyAFailedSendHasAReason = (r: { readonly reason?: unknown; readonly status: string }): boolean => r.reason === undefined || r.status === 'failed';
const REASON_REFUSAL = { message: 'only a failed send names the reason nothing left', path: ['reason'] };
export const SendResultSchema = SendResultShape.refine(onlyAFailedSendHasAReason, REASON_REFUSAL);
export type SendResult = z.infer<typeof SendResultSchema>;

/**
 * The lease a directive's claim minted, which the fetch answers and every transition of that claim
 * presents. A transition under an earlier claim's lease is refused, so one sent again cannot pass as
 * a later claim's.
 */
export const LeaseTokenSchema = z.string().uuid();

/** `sending`'s body: the lease it is marked under. */
export const SendingRequestSchema = z.object({ lease_token: LeaseTokenSchema }).strict();

/** `send-result`'s body: what the send established, under the lease it was sent under. */
export const SendReportSchema = SendResultShape.extend({ lease_token: LeaseTokenSchema }).strict().refine(onlyAFailedSendHasAReason, REASON_REFUSAL);

/**
 * A provider's own status for a message the adapter sent, reported by directive id — the id the
 * adapter handed the provider as the message's callback data, which every status echoes. It
 * resolves a directive whose send left with no answer (`sending` or `unknown`): `sent`, `delivered`
 * and `read` mean the provider has it, `failed` that it does not.
 */
export const ProviderStatusSchema = z
    .object({
        status: z.enum(['sent', 'delivered', 'read', 'failed']),
        provider_message_id: NonAddressStringSchema,
        provider_timestamp: z.string().min(1).optional(),
    })
    .strict();

/** B.7 — metadata-only ingress boundary row (no content field, ever). */
export const ChannelIngressAuditSchema = z
    .object({
        event_type: z.literal('channel.ingress'),
        channel_name: ChannelNameSchema,
        session_key: z.string().min(1),
        correlation_id: z.string().min(1).optional(),
        idempotency_key: ContentRefSchema,
        channel_message_id: NonAddressStringSchema.optional(),
        party_ref: PartyRefSchema,
        channel_signature_verified: z.boolean(),
        provider_timestamp: z.string().min(1).optional(),
        runtime_timestamp: z.string().min(1),
        content_ref: ContentRefSchema,
        conversation_turn_seq: z.number().int().min(0),
        attested_by: AttestedBySchema,
    })
    .strict();

/** B.7 — metadata-only egress boundary row (no content field, ever). */
export const ChannelEgressAuditSchema = z
    .object({
        event_type: z.literal('channel.egress'),
        channel_name: ChannelNameSchema,
        /** A reply's session; absent on a reaction's message, which names the record that caused it as `origin`. */
        session_key: z.string().min(1).optional(),
        origin: DirectiveOriginSchema.optional(),
        /** Why nothing left, from the closed outcome vocabulary. */
        undelivered_reason: UndeliveredReasonSchema.optional(),
        correlation_id: z.string().min(1).optional(),
        recipient_ref: PartyRefSchema,
        provider_timestamp: z.string().min(1).optional(),
        runtime_timestamp: z.string().min(1),
        content_ref: ContentRefSchema,
        conversation_turn_seq: z.number().int().min(0).optional(),
        delivery_mode: DeliveryModeSchema,
        template: DirectiveTemplateRefSchema.optional(),
        send_result_status: SendResultStatusSchema,
        provider_message_id: NonAddressStringSchema.optional(),
        attested_by: AttestedBySchema,
        /**
         * Present on the record of a provider status that settled a send recorded before it with no
         * answer: the status that send stood in (`sending` or `unknown`). Both records carry the
         * directive id as `correlation_id`; the earlier one stays as it was, this one says what
         * became of it.
         */
        resolves: z.enum(['sending', 'unknown']).optional(),
    })
    .strict()
    // A send has ONE cause: the turn of a session, or the record a reaction names.
    .refine((r) => (r.session_key !== undefined && r.conversation_turn_seq !== undefined && r.origin === undefined)
        || (r.session_key === undefined && r.conversation_turn_seq === undefined && r.origin !== undefined), {
        message: 'an egress names either the session and turn that caused it, or the record, and never both or neither',
        path: ['origin'],
    });
export type ChannelEgressAudit = z.infer<typeof ChannelEgressAuditSchema>;

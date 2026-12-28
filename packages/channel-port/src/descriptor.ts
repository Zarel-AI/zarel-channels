// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * Transport descriptor — the capability descriptor an adapter package ships as
 * code. A deployment installs a set of them, and a composition root assembles
 * that set into the transport resolver; there is no per-tenant registry. The
 * runtime consumes descriptors generically and never names a vendor. A
 * descriptor's `namespace` is identity math: changing it is a new namespace,
 * never an update of this one.
 */

import { z } from 'zod';
import { NamespaceIdSchema } from './namespaces.js';

export const TransportIdSchema = z
    .string()
    .regex(/^[a-z][a-z0-9-]*$/)
    .brand<'TransportId'>();

/** Who can honestly attest a delivery fact (the B.7 honesty field). */
export const AttestedBySchema = z.enum(['runtime', 'channel_provider']);

/** Channel-legal delivery constraint class (drives freeform/template/deferred). */
export const DeliveryConstraintClassSchema = z.enum(['none', 'windowed_template', 'deliverability']);

/**
 * Who a transport lets a message reach WITHOUT the recipient having written first. Closed, and declared once:
 * the runtime reads it and names no vendor, and a new kind of constraint is added here once, from where any transport
 * declares it.
 * - `any`: any recipient the channel can address;
 * - `prior_contact`: only a party that wrote to the channel before;
 * - `windowed_template`: freeform within `window_hours` of the party's last message, an approved template outside it.
 */
export const InitiationSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('any') }).strict(),
    z.object({ kind: z.literal('prior_contact') }).strict(),
    z.object({ kind: z.literal('windowed_template'), window_hours: z.number().int().min(1).max(24 * 30) }).strict(),
]);

/**
 * What an outbound message came to, as an adapter reports it and as the runtime records it on the `channel.egress`
 * record: delivered, accepted, or undelivered with one of these reasons. It is all the runtime knows of a
 * provider's rules. `cap_reached` is the runtime's own: the tenant's `messages` cap, judged before any adapter;
 * `record_gone` is too: the record a reaction's message speaks of no longer exists, found at the directive's fetch.
 */
export const UNDELIVERED_REASONS = [
    'outside_window',
    'no_prior_contact',
    'template_not_approved',
    'recipient_unknown',
    'provider_refused',
    'cap_reached',
    'record_gone',
] as const;
export const UndeliveredReasonSchema = z.enum(UNDELIVERED_REASONS);
export type UndeliveredReason = z.infer<typeof UndeliveredReasonSchema>;

/** What the provider's message id can promise for idempotency + audit. */
export const MessageIdShapeSchema = z.enum(['opaque', 'address_shaped']);

/** How assistant turns leave: sync response/SSE (web-session, principal-direct) vs adapter-delivered outbox. */
export const EgressModeSchema = z.enum(['inline', 'directive']);

export const AudienceSchema = z.enum(['human', 'machine']);

/**
 * What a transport carries (ADR-0148 D6): a CONVERSATION — turns in and replies out, the channel
 * machinery; a DELIVERY — a one-off message to an address custody holds (a verification code, a
 * recovery code, a security notice), the deployment's own; or a NOTIFICATION — the tenant's own messages
 * out and none in (a tenant's SMTP sender). A transport that carries conversations may carry deliveries
 * too; a notification transport carries nothing else. A channel may name a transport that carries
 * conversations or notifications, but a notification channel is named only by a `message` effect, never
 * as a conversation; a recovery method kind names only a transport that delivers it.
 */
export const CarriesSchema = z.enum(['conversation', 'delivery', 'notification']);

/** The kind of recovery method a delivery transport reaches (`email`; later `sms`, `whatsapp`). */
export const DeliveryKindSchema = z.string().regex(/^[a-z][a-z0-9_]*$/).brand<'DeliveryKind'>();
export type DeliveryKind = z.infer<typeof DeliveryKindSchema>;

/**
 * What one field of a transport's credential is for. The tenant connects its OWN account with the provider
 * (`docs/policies/channels.md` §9), and what that takes differs by transport, so the transport declares it and every layer
 * that handles the credential (the route that takes it, custody that seals it, the page that asks for it) is driven by the
 * declaration and names no vendor:
 * - `token`: what calls the provider (a bot token, an access token); the credential is answered masked as its last four characters;
 * - `verifier`: what proves a delivery is the provider's, supplied by the tenant (the provider's own app secret);
 * - `generated_verifier`: the same, chosen by custody at every write, never supplied (a webhook secret the edge registers);
 * - `handshake_verifier`: what the provider presents when it verifies the webhook address before any delivery (Meta's verify
 *   token), supplied by the tenant: whoever knows it can complete that handshake for the tenant's address, so it is a secret,
 *   and custody hands it only to the edge's verification;
 * - `setting`: any other value the provider's calls need, which is no secret (a number's id, an account's id).
 */
export const CredentialFieldRoleSchema = z.enum(['token', 'verifier', 'generated_verifier', 'handshake_verifier', 'setting']);
export type CredentialFieldRole = z.infer<typeof CredentialFieldRoleSchema>;

/**
 * Whether a field of the role holds a secret: every role but a `setting`. The route that takes a credential marks such a
 * field secret, so the credential catalogue tells a client to ask for it without showing it; custody answers no field back.
 */
export function credentialRoleIsSecret(role: CredentialFieldRole): boolean {
    return role !== 'setting';
}

export const CredentialFieldSchema = z
    .object({
        /** The field's name on the wire and in custody. */
        field: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
        role: CredentialFieldRoleSchema,
        /**
         * The form a value must have, a regular expression's source, where the provider refuses any other: a value off it can only fail
         * at the first send, which the tenant would never see. Asked by the route that takes the credential and by custody that seals it.
         */
        form: z.string().min(1).max(128).refine((source) => { try { new RegExp(source); return true; } catch { return false; } }, { message: 'a credential field\'s form is not a regular expression' }).optional(),
    })
    .strict();
export type CredentialField = z.infer<typeof CredentialFieldSchema>;

/** What kind of word on a person's language a transport can give: the country of their number, or a language tag. */
export const LocaleHintKindSchema = z.enum(['country', 'language']);
export type LocaleHintKind = z.infer<typeof LocaleHintKindSchema>;

/** One field of a channel template a transport takes, and the values it accepts of it. */
export const TemplateFieldSchema = z
    .object({
        field: z.enum(['category']),
        values: z.array(z.string().regex(/^[a-z][a-z0-9-]*$/)).min(1),
    })
    .strict();
export type TemplateField = z.infer<typeof TemplateFieldSchema>;

export const TransportDescriptorSchema = z
    .object({
        transport: TransportIdSchema,
        namespace: NamespaceIdSchema,
        delivery_constraint_class: DeliveryConstraintClassSchema,
        /** Who a message may reach with no word from the recipient first: what publish judges a contract's `message` effect against. */
        initiation: InitiationSchema,
        /**
         * The address forms (a contract field's `format`) the transport reaches a person by with no word from them, from a value
         * the runtime hands it in transit at a directive's fetch. Empty: only a party that wrote first (a Telegram bot).
         */
        reachable_by: z.array(z.enum(['phone', 'email'])),
        /**
         * The fields of a channel template its provider takes, each with the values it accepts (WhatsApp files a template under
         * a `category`). A field it lists is required of every template of a channel on it; a field it does not list is refused.
         * Publish judges both reading this, and names no transport. Empty: the transport takes no field of a template.
         */
        template_fields: z.array(TemplateFieldSchema).refine((fields) => new Set(fields.map((f) => f.field)).size === fields.length, { message: 'a transport lists a template field once' }),
        /**
         * What the transport can say of a person's language, which its adapter attaches to the party when it has it: the
         * country of a WhatsApp number, a Telegram `language_code`. Present exactly when it can; the runtime maps the hint to a
         * locale, and the adapter never chooses one. Absent: the transport says nothing of it.
         */
        locale_hint: LocaleHintKindSchema.optional(),
        attestation: z.array(AttestedBySchema).min(1),
        message_id_shape: MessageIdShapeSchema,
        egress_mode: EgressModeSchema,
        default_audience: AudienceSchema,
        carries: z.array(CarriesSchema).min(1),
        /**
         * The structured actions a message on the transport can carry for a person to press, and how many bytes of opaque
         * data each carries back: an approver's notice offers its request's two decisions as such actions. Present
         * exactly when a message can carry them; absent, no approver's notice is sent on the transport, because nobody could
         * decide there. The adapter renders and parses them; the runtime names no vendor's form of them.
         */
        actions: z.object({ kind: z.literal('buttons'), max_data_bytes: z.number().int().min(1) }).strict().optional(),
        /**
         * The longest text one message on the transport carries, in UTF-16 code units (how Telegram and WhatsApp count a
         * message's characters): a provider refuses a longer one whole. Declared by every transport that carries actions,
         * since an approver's notice, and the edit a press makes of it, are cut to fit it ({@link fitText}).
         */
        max_text_length: z.number().int().min(1).optional(),
        /** The recovery method kind it delivers — present exactly when it carries deliveries. */
        delivery_kind: DeliveryKindSchema.optional(),
        /** What a tenant connects its provider account with: present exactly when the transport carries conversations or notifications through one. */
        credential: z.array(CredentialFieldSchema).min(2).optional(),
        version: z.number().int().min(1),
    })
    .strict()
    .refine((d) => d.carries.includes('delivery') === (d.delivery_kind !== undefined), {
        message: 'a transport names the recovery method kind it delivers exactly when it carries deliveries',
        path: ['delivery_kind'],
    })
    .refine((d) => (d.delivery_constraint_class === 'windowed_template') === (d.initiation.kind === 'windowed_template'), {
        message: 'a windowed-template delivery constraint and a windowed-template initiation are one fact: a transport declares both or neither',
        path: ['initiation'],
    })
    .refine((d) => !d.carries.includes('notification') || d.carries.length === 1, {
        message: 'a transport that carries notifications carries nothing else: it sends the tenant\'s messages and receives none',
        path: ['carries'],
    })
    .refine((d) => d.credential === undefined || d.carries.includes('conversation') || d.carries.includes('notification'), {
        message: 'only a transport that carries conversations or notifications declares a credential',
        path: ['credential'],
    })
    .refine((d) => d.credential === undefined || (
        d.credential.filter((f) => f.role === 'token').length === 1
        && d.credential.filter((f) => f.role === 'verifier' || f.role === 'generated_verifier').length === (d.carries.includes('conversation') ? 1 : 0)
    ), { message: 'a credential declares exactly one token, and exactly one verifier when the transport receives deliveries (a notification transport receives none)', path: ['credential'] })
    .refine((d) => d.credential === undefined || d.credential.filter((f) => f.role === 'handshake_verifier').length <= (d.carries.includes('conversation') ? 1 : 0), {
        message: 'a credential declares at most one handshake verifier, and none when the transport receives no deliveries',
        path: ['credential'],
    })
    .refine((d) => d.credential === undefined || new Set(d.credential.map((f) => f.field)).size === d.credential.length, {
        message: 'a credential field is declared twice',
        path: ['credential'],
    })
    .refine((d) => new Set(d.carries).size === d.carries.length, { message: 'a carriage is listed twice', path: ['carries'] })
    .refine((d) => d.actions === undefined || d.max_text_length !== undefined, {
        message: 'a transport that carries actions declares the longest text a message carries, which a notice is cut to fit',
        path: ['max_text_length'],
    })
    .refine((d) => d.actions === undefined || d.carries.includes('conversation'), {
        message: 'only a transport that carries conversations carries actions: a press comes back from the party it was sent to',
        path: ['actions'],
    });
export type TransportDescriptor = z.infer<typeof TransportDescriptorSchema>;

/** The mark a text cut to fit a message ends its cut part with. */
const CUT_MARK = '…';

/**
 * `head` then `tail`, in at most `max` UTF-16 code units (a transport's `max_text_length`): when both do not fit, the
 * head is cut, never inside a character a surrogate pair spells, and ends in `…`, and the tail is kept whole — an
 * approver's notice keeps its link, a pressed message the answer to the press. A tail longer than `max` is the caller's
 * to avoid; it is returned whole, and the provider refuses it.
 */
export function fitText(head: string, tail: string, max: number): string {
    if (head.length + tail.length <= max) return head + tail;
    const room = max - tail.length - CUT_MARK.length;
    if (room < 0) return tail;
    let end = room;
    // A high surrogate at the cut would leave half a character.
    const last = head.charCodeAt(end - 1);
    if (end > 0 && last >= 0xd800 && last <= 0xdbff) end -= 1;
    return `${head.slice(0, end)}${CUT_MARK}${tail}`;
}

/** Whether a message on the transport can carry the actions a person presses: where an approver can decide. */
export function carriesActions(descriptor: Pick<TransportDescriptor, 'actions'>): boolean {
    return descriptor.actions !== undefined;
}

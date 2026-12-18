// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0133 §B.9 / R11 — the WhatsApp Cloud API adapter (the launch transport).
 *
 * An edge component that holds nothing: the app secret that signs a webhook, the Graph client's
 * credentials and the map between a party and its business-scoped user ID (B.3, PII stays at the
 * edge) are all custody's, asked when a request arrives (`docs/policies/channels.md` §9, §10; the
 * party's key never leaves custody, which derives the `party_ref`). It verifies webhook
 * authenticity fail-closed, and drives BOTH legs through the `ChannelDuplexClient` (the single
 * governed ingress). The runtime never sees a user's WhatsApp address — only the keyed
 * `party_ref`. It never reads or holds a phone: Meta withholds it from a user with a username, and
 * the user ID it always sends is enough to answer.
 *
 * The Graph API is a `WhatsAppGraphClient` PORT, so ingress/egress test against a stub without a
 * live WABA; `createWhatsAppGraphClient` is its HTTP implementation over the egress proxy.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { canonicalizeWhatsAppUserId, countryOfPhone, deriveIdempotencyKey } from '@zarel-ai/channel-port';
import type { ChannelDirectiveContent } from '@zarel-ai/sdk';
import { ZarelAPIError, type ChannelProviderStatus } from '@zarel-ai/sdk';
import type { ChannelDuplexClient, DirectiveSender, DirectiveSendOutcome, PartyLocaleHint } from '../../duplex-client.js';
import { WHATSAPP_TEMPLATE_CATEGORIES, type WhatsAppTemplateCategory } from './whatsapp-template-categories.js';
import { templateStatusOf } from './whatsapp-graph-client.js';

/**
 * Verify Meta's `X-Hub-Signature-256` (HMAC-SHA256 over the RAW body with the app
 * secret). Fail-closed: missing/malformed/mismatched ⇒ false, checked BEFORE any runtime
 * call. Constant-time compare.
 */
export function verifyXHubSignature(rawBody: string, signatureHeader: string | undefined, appSecret: string): boolean {
    if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
    const provided = signatureHeader.slice('sha256='.length);
    const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex');
    if (provided.length !== expected.length) return false;
    try {
        return timingSafeEqual(Buffer.from(provided, 'hex'), Buffer.from(expected, 'hex'));
    } catch {
        return false;
    }
}

/**
 * What one Graph API send established, as the client that made the request knows it: `accepted`
 * with the provider `wamid`; `refused` when the request was never written or the API answered
 * that it will not deliver it; `unknown` when it was written and no answer said whether WhatsApp
 * has it (a timeout, a broken connection, a 5xx, an unreadable answer).
 */
export type WhatsAppSendResult =
    | { readonly outcome: 'accepted'; readonly messageId: string }
    | { readonly outcome: 'refused' }
    | { readonly outcome: 'unknown' };

/**
 * Whom a send is addressed to: a user it has the business-scoped user ID of, set as the request's `recipient` (Meta sends to a BSUID
 * whether or not the user shares a phone), or a phone number, set as `to` — the only address of a person who never wrote.
 */
export type WhatsAppRecipient = { readonly userId: string } | { readonly phone: string };

/** What the provider answers of a template it was asked to take (or asked about). */
export type WhatsAppTemplateStatus = 'pending' | 'approved' | 'paused' | 'rejected';

/** A template as the provider takes it: the contract's text, under the name the adapter derives and the fields its transport requires. */
export interface WhatsAppTemplateSubmission {
    readonly name: string;
    readonly language: string;
    readonly category: WhatsAppTemplateCategory;
    readonly body: string;
    readonly variables: ReadonlyArray<{ readonly name: string; readonly example?: string }>;
}

/**
 * What the provider answered of a template: `known` with its state and its own id; `unknown_template` when it holds none by that name
 * and language; `refused` when it will not take the request as made; `unknown` when no answer said (a timeout, a 5xx, an unreadable answer).
 */
export type WhatsAppTemplateAnswer =
    | { readonly outcome: 'known'; readonly status: WhatsAppTemplateStatus; readonly providerTemplateId: string }
    | { readonly outcome: 'unknown_template' }
    | { readonly outcome: 'refused' }
    | { readonly outcome: 'unknown' };

/**
 * The Graph API surface the adapter needs. Only test stubs implement it today. An implementation
 * is built per channel, from the credentials the tenant loads on that channel — its own Meta app
 * and WhatsApp account, never one of Zarel's (maintainer ruling, 2026-11-02).
 */
export interface WhatsAppGraphClient {
    /**
     * Send a freeform text message inside the 24h window to `to`. `callbackData` is set as the message's
     * `biz_opaque_callback_data`, which WhatsApp echoes in every status webhook for it — the
     * directive id, so a status settles the directive it is about. The Cloud API takes NO
     * idempotency key, so a send the runtime re-issued would be a second message: which is why a
     * send that may have arrived is never re-sent, and is settled by its status instead.
     */
    sendText(to: WhatsAppRecipient, text: string, callbackData: string): Promise<WhatsAppSendResult>;
    /**
     * Send the approved template `name` in `language` to `to`, each parameter carried under its name (the template is submitted with
     * named parameters). The same callback data and the same outcomes as `sendText`: nothing is re-sent.
     */
    sendTemplate(to: WhatsAppRecipient, template: { readonly name: string; readonly language: string; readonly parameters: ReadonlyArray<{ readonly name: string; readonly value: string }> }, callbackData: string): Promise<WhatsAppSendResult>;
    /** Ask the provider to take a template (`POST /{waba_id}/message_templates`): it answers `pending`, approval being asynchronous. */
    submitTemplate(template: WhatsAppTemplateSubmission): Promise<WhatsAppTemplateAnswer>;
    /** The provider's state of the template `name` in `language`. */
    templateStatus(name: string, language: string): Promise<WhatsAppTemplateAnswer>;
}

/**
 * The edge's map between a party and the business-scoped user IDs it has written from, which custody keeps. A party is keyed by the
 * first ID, and Meta regenerates a user's ID when they change number, so a later ID is recorded against the party it replaces and
 * becomes the one a reply is sent to. Custody derives the `party_ref` under the tenant's key, which never leaves it, so the edge holds
 * no key; each call is one atomic operation of custody, so two webhooks handled at once cannot split one user into two parties, nor
 * move a party back to an ID it has left.
 */
export interface WhatsAppPartyStore {
    /**
     * `userId` writes: answer the party it is, recording it as a new party's address when it was none's. An ID already recorded as a
     * later address of a party is that party, and a known party keeps the ID it is reached at.
     */
    introduce(userId: string): Promise<string>;
    /**
     * Meta reports that the user reached at `previousUserId` is now `userId`. When the party that was is still reached at `previousUserId`,
     * `userId` is recorded against it and becomes the ID it is reached at. Anything else — the party unknown, or already moved on — changes nothing.
     */
    moved(previousUserId: string, userId: string): Promise<void>;
    /** The party wrote at `at`: its window opens from the latest such time, and a retried older message never shortens it. */
    recordInbound(partyRef: string, at: Date, hint?: PartyLocaleHint): Promise<void>;
    /** The ID `partyRef` is now reached at and when it last wrote, or null when the edge never recorded the party. */
    reachOf(partyRef: string): Promise<{ readonly userId: string; readonly lastInboundAt: Date | null; readonly localeHint: PartyLocaleHint | null } | null>;
}

/**
 * WhatsApp lets a business send freeform text only within 24 hours of the user's last message to it
 * (the customer service window). Outside it only an approved template is accepted: a directive that names one
 * the runtime holds as `approved` is sent as that template, one that names none is `outside_window`, and one
 * whose template is not approved is `template_not_approved` — each refused here, before a request is written.
 */
export const CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface WhatsAppAdapterConfig {
    /**
     * The declared channel id this adapter serves (its credential's channel). Part of the
     * `deriveIdempotencyKey(channel, wamid)` derivation (FR-C03) so a re-fired provider
     * message dedupes; the runtime scopes dedupe to `(tenant, credential channel)` anyway.
     */
    readonly channel_name: string;
    /** The tenant's own Meta app secret for X-Hub-Signature-256 verification, asked when a webhook arrives: custody answers it. */
    readonly appSecret: () => Promise<string>;
    /** The Graph client, built when a send needs it from the credential custody holds. */
    readonly graph: () => Promise<WhatsAppGraphClient>;
    /** The edge store: which party a user ID is, and which ID a party is reached at. */
    readonly parties: WhatsAppPartyStore;
    /** The clock: the window's edge, and the time of a message whose own timestamp is missing. */
    readonly now: () => Date;
}

export interface WhatsAppInbound {
    readonly wamid: string;
    /** The sender's business-scoped user ID (`from_user_id`), canonical. */
    readonly fromUserId: string;
    readonly text: string;
    /** The provider's clock (ISO-8601), from the Cloud API `timestamp` (unix seconds). */
    readonly providerTimestamp?: string;
    /** The country of the sender's number when Meta shared it (`from`): the transport's hint of their language. The number itself goes no further. */
    readonly country?: string;
}

/** Convert a Cloud API unix-seconds `timestamp` string to ISO-8601, or undefined. */
function providerTimestampToIso(timestamp: unknown): string | undefined {
    if (typeof timestamp !== 'string') return undefined;
    const secs = Number(timestamp);
    if (!Number.isFinite(secs) || secs <= 0) return undefined;
    return new Date(secs * 1000).toISOString();
}

/**
 * A user's new business-scoped user ID, from the `user_changed_number` or `user_changed_user_id`
 * system message Meta sends when it regenerates one.
 */
export interface WhatsAppUserIdChange {
    readonly previousUserId: string;
    readonly userId: string;
}

/**
 * What the adapter answered a webhook. `accepted: false` must be answered with a non-2xx status:
 * Meta then keeps the delivery as failed and tries it again, so nothing it sent is acknowledged and
 * dropped. `signature` is a body Meta did not sign, refused before any of it reaches the runtime;
 * `unattributable` is a body that is not a webhook the adapter can read, or that holds a message it
 * cannot read: a text it cannot tie to a party or read, an ID change it cannot read, or one that is
 * not an object. The messages before it and the body's statuses were taken, and are taken again
 * without effect on the retry: a turn by its key, a change by its compare.
 */
export type WhatsAppWebhookAnswer =
    | { readonly accepted: true; readonly wamids: readonly string[] }
    | { readonly accepted: false; readonly refusal: 'signature' | 'unattributable' };

/** One Cloud API status for a message the adapter sent, keyed by the directive id it echoes. */
export interface WhatsAppStatus {
    readonly directiveId: string;
    readonly status: ChannelProviderStatus;
}

type WebhookItem = Readonly<Record<string, unknown>>;
/**
 * A change's value: its statuses, its messages as sent — one that is not an object is a message the adapter cannot read — and, for a
 * template status change, the template it names.
 */
type WebhookValue = { readonly messages: readonly unknown[]; readonly statuses: readonly WebhookItem[]; readonly templateUpdate?: WhatsAppTemplateUpdate };

/** A template's new state as Meta reports it in a `message_template_status_update` change: the name the adapter submitted it under, and the state. */
export interface WhatsAppTemplateUpdate {
    readonly name: string;
    /** The provider's language code of the template the change names. */
    readonly language: string;
    readonly status: 'pending' | 'approved' | 'paused' | 'rejected';
    readonly providerTemplateId?: string;
}

/**
 * The provider's language code for each locale the contract supports: the adapter's own mapping, because the provider holds one template
 * per `(name, language code)` and the contract names a locale. A locale in none is not submitted.
 */
const META_LANGUAGE: Readonly<Record<string, string>> = { en: 'en_US', es: 'es' };

export function metaLanguageOf(locale: string): string | undefined {
    return Object.prototype.hasOwnProperty.call(META_LANGUAGE, locale) ? META_LANGUAGE[locale] : undefined;
}

/** The locale a provider's language code stands for, when the adapter submits it. */
export function localeOfMetaLanguage(language: string): string | undefined {
    return Object.entries(META_LANGUAGE).find(([, code]) => code === language)?.[0];
}

/** A name the adapter submits a template under: lowercase letters, digits and underscores, which is all the provider allows. */
export function providerTemplateName(templateId: string, version: number): string {
    return `${templateId.replace(/-/g, '_')}_v${String(version)}`;
}

/** The template a `message_template_status_update` change names, when it names one in a state that decides a send. */
function templateUpdateOf(field: unknown, value: WebhookItem): WhatsAppTemplateUpdate | undefined {
    if (field !== 'message_template_status_update') return undefined;
    const status = templateStatusOf(value.event);
    const name = value.message_template_name;
    const language = value.message_template_language;
    if (status === undefined || typeof name !== 'string' || name === '' || typeof language !== 'string' || language === '') return undefined;
    const id = value.message_template_id;
    const providerTemplateId = typeof id === 'string' ? id : typeof id === 'number' ? String(id) : undefined;
    return { name, language, status, ...(providerTemplateId !== undefined ? { providerTemplateId } : {}) };
}

const isObject = (value: unknown): value is WebhookItem => typeof value === 'object' && value !== null && !Array.isArray(value);
const objectsOf = (value: unknown): WebhookItem[] => (Array.isArray(value) ? value.filter(isObject) : []);

const optionalTemplateUpdate = (update: WhatsAppTemplateUpdate | undefined): { readonly templateUpdate?: WhatsAppTemplateUpdate } => (update === undefined ? {} : { templateUpdate: update });

/** The `value` objects of a Cloud API webhook body, or null when the body is not one. */
function webhookValues(rawBody: string): WebhookValue[] | null {
    let doc: unknown;
    try {
        doc = JSON.parse(rawBody);
    } catch {
        return null;
    }
    if (!isObject(doc) || !Array.isArray(doc.entry)) return null;
    return objectsOf(doc.entry)
        .flatMap((e) => objectsOf(e.changes))
        .flatMap((c) => (isObject(c.value) ? [{ field: c.field, value: c.value }] : []))
        .map(({ field, value: v }): WebhookValue => ({
            ...optionalTemplateUpdate(templateUpdateOf(field, v)),
            // An absent `messages` is a body of statuses; one present and not a list stands as one
            // message that is not an object, which `parseMessages` reads as unreadable.
            messages: v.messages === undefined ? [] : Array.isArray(v.messages) ? v.messages : [null],
            statuses: objectsOf(v.statuses),
        }));
}

const PROVIDER_STATUSES: ReadonlySet<string> = new Set(['sent', 'delivered', 'read', 'failed']);

/** A directive id is a UUID; callback data of any other shape was set by something else. */
const DIRECTIVE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Every status in a Cloud API webhook body that names the directive it is about — the
 * `biz_opaque_callback_data` the adapter set on the send. A status without it, or whose callback
 * data is not a directive id (a message sent by something else), or of a kind outside
 * sent/delivered/read/failed is not the runtime's.
 */
function parseStatuses(values: readonly WebhookValue[]): WhatsAppStatus[] {
    return values.flatMap((v) => v.statuses).flatMap((s): WhatsAppStatus[] => {
        const directiveId = s.biz_opaque_callback_data;
        const status = s.status;
        const wamid = s.id;
        if (typeof directiveId !== 'string' || typeof status !== 'string' || typeof wamid !== 'string') return [];
        if (!DIRECTIVE_ID.test(directiveId)) return [];
        if (!PROVIDER_STATUSES.has(status)) return [];
        const providerTimestamp = providerTimestampToIso(s.timestamp);
        return [{
            directiveId,
            status: {
                status: status as ChannelProviderStatus['status'],
                provider_message_id: wamid,
                ...(providerTimestamp ? { provider_timestamp: providerTimestamp } : {}),
            },
        }];
    });
}

/** The system message types that report a user's new business-scoped user ID. */
const USER_ID_CHANGES: ReadonlySet<string> = new Set(['user_changed_number', 'user_changed_user_id']);

/** A canonical user ID read from `value`, or null when it holds none. */
function userIdOf(value: unknown): string | null {
    return typeof value === 'string' ? canonicalizeWhatsAppUserId(value) : null;
}

/** A text message's turn, or null when it names no sender, no id or no body the adapter can read. */
function parseText(message: WebhookItem): WhatsAppInbound | null {
    const wamid = message.id;
    const fromUserId = userIdOf(message.from_user_id);
    const text = isObject(message.text) ? message.text.body : undefined;
    if (typeof wamid !== 'string' || fromUserId === null || typeof text !== 'string') return null;
    const providerTimestamp = providerTimestampToIso(message.timestamp);
    const country = typeof message.from === 'string' ? countryOfPhone(message.from) : undefined;
    return { wamid, fromUserId, text, ...(providerTimestamp ? { providerTimestamp } : {}), ...(country !== undefined ? { country } : {}) };
}

/** One message of a webhook the adapter acts on: a turn, a change of ID, or one it cannot read. */
type WebhookMessage =
    | { readonly kind: 'text'; readonly inbound: WhatsAppInbound }
    | { readonly kind: 'change'; readonly change: WhatsAppUserIdChange }
    | { readonly kind: 'unreadable' };

/**
 * Every inbound TEXT message of a Cloud API webhook body, and every change of a user's ID, in the
 * order Meta sent them; every other message is not the adapter's. Only typed text is a turn: an
 * interactive or button reply is a structured action, which code handles or nothing does, and is
 * never handed to the model as text — a decision is never text the model interprets
 * (`regulatory.md` §3).
 */
function parseMessages(values: readonly WebhookValue[]): WebhookMessage[] {
    return values.flatMap((v) => v.messages).flatMap((message): WebhookMessage[] => {
        if (!isObject(message)) return [{ kind: 'unreadable' }];
        if (message.type === 'text') {
            const inbound = parseText(message);
            return [inbound === null ? { kind: 'unreadable' } : { kind: 'text', inbound }];
        }
        if (message.type !== 'system' || !isObject(message.system)) return [];
        const system = message.system;
        if (typeof system.type !== 'string' || !USER_ID_CHANGES.has(system.type)) return [];
        const previousUserId = userIdOf(system.previous_user_id);
        const userId = userIdOf(system.user_id);
        return [previousUserId === null || userId === null
            ? { kind: 'unreadable' }
            : { kind: 'change', change: { previousUserId, userId } }];
    });
}

export class WhatsAppAdapter implements DirectiveSender {
    constructor(
        private readonly config: WhatsAppAdapterConfig,
        private readonly duplex: ChannelDuplexClient,
    ) {}

    /**
     * Leg 1 — inbound webhook: verify signature (fail-closed) → parse → in the order Meta sent them,
     * carry each changed user ID over to its party, and ingest one governed turn per text for the
     * party its sender is. A delivery STATUS for a message the adapter sent is reported by the
     * directive id it echoes, which settles a send that left with no answer; it makes no turn. A
     * message the adapter cannot read stops the messages after it — one of them could be a text the
     * change it failed to read would have joined to its party — and refuses the webhook, so Meta
     * sends the whole body again. Returns the `wamid`s taken so the caller can dedupe adapter-side.
     */
    async handleWebhook(rawBody: string, signatureHeader: string | undefined): Promise<WhatsAppWebhookAnswer> {
        if (!verifyXHubSignature(rawBody, signatureHeader, await this.config.appSecret())) {
            return { accepted: false, refusal: 'signature' }; // fail-closed — reject BEFORE any runtime call
        }
        const values = webhookValues(rawBody);
        if (values === null) return { accepted: false, refusal: 'unattributable' };

        let unreadable = false;
        const wamids: string[] = [];
        for (const message of parseMessages(values)) {
            if (message.kind === 'unreadable') {
                unreadable = true;
                break;
            }
            switch (message.kind) {
            case 'change': await this.carryParty(message.change); break;
            case 'text':
                await this.ingest(message.inbound);
                wamids.push(message.inbound.wamid);
                break;
            }
        }
        // Statuses after the turns: a status the runtime refuses fails the webhook, and the provider's
        // retry re-delivers a message the runtime already deduplicates by its key.
        await this.reportStatuses(values);
        await this.reportTemplateUpdates(values);
        return unreadable ? { accepted: false, refusal: 'unattributable' } : { accepted: true, wamids };
    }

    /** A user's new ID joins the party of the ID it replaces, so a change of number is the same party and the same conversation. */
    private async carryParty(change: WhatsAppUserIdChange): Promise<void> {
        await this.config.parties.moved(change.previousUserId, change.userId);
    }

    /** When the user wrote: the provider's clock, never later than ours, else ours. */
    private inboundTime(inbound: WhatsAppInbound): Date {
        const now = this.config.now();
        if (inbound.providerTimestamp === undefined) return now;
        const at = new Date(inbound.providerTimestamp);
        return at.getTime() > now.getTime() ? now : at;
    }

    private async ingest(inbound: WhatsAppInbound): Promise<void> {
        const partyRef = await this.config.parties.introduce(inbound.fromUserId);
        await this.config.parties.recordInbound(partyRef, this.inboundTime(inbound), inbound.country !== undefined ? { kind: 'country', value: inbound.country } : undefined);
        // FR-C03: the wamid IS the WhatsApp channel_message_id (opaque, not address-shaped
        // ⇒ carried verbatim). A re-fired webhook (same wamid) derives the same key and is
        // deduped runtime-side before a second turn. B.7: the crossing is provider-attested
        // (the X-Hub signature just verified), so the channel.ingress row records
        // attested_by='channel_provider' + signature_verified=true + the provider clock.
        await this.duplex.ingest({
            partyRef,
            channelName: this.config.channel_name,
            message: inbound.text,
            idempotencyKey: deriveIdempotencyKey(this.config.channel_name, inbound.wamid),
            attestation: {
                signature_verified: true,
                attested_by: 'channel_provider',
                channel_message_id: inbound.wamid,
                ...(inbound.providerTimestamp ? { provider_timestamp: inbound.providerTimestamp } : {}),
            },
        });
    }

    /**
     * Each status is reported by the directive it names. One the runtime answers 404 or 403 for is
     * not about a live directive of this channel — the number is shared with another sender, or the
     * directive is gone — so it is skipped and the batch goes on. Anything else fails the webhook,
     * and the provider re-delivers it.
     */
    private async reportStatuses(values: readonly WebhookValue[]): Promise<void> {
        for (const { directiveId, status } of parseStatuses(values)) {
            try {
                await this.duplex.reportProviderStatus(directiveId, status);
            } catch (err) {
                if (err instanceof ZarelAPIError && (err.status === 404 || err.status === 403)) continue;
                throw err;
            }
        }
    }

    /**
     * A template's new state, as Meta reports it, is written to the runtime against the template version it names. The name is the
     * adapter's own derivation, so it is found among the channel's templates; one that is none of them (another sender's) changes nothing.
     */
    private async reportTemplateUpdates(values: readonly WebhookValue[]): Promise<void> {
        const updates = values.flatMap((v) => (v.templateUpdate === undefined ? [] : [v.templateUpdate]));
        if (updates.length === 0) return;
        const { templates } = await this.duplex.templates();
        for (const update of updates) {
            const template = templates.find((t) => providerTemplateName(t.template_id, t.version) === update.name);
            const locale = localeOfMetaLanguage(update.language);
            if (template === undefined || locale === undefined || !template.locales.some((l) => l.locale === locale)) continue;
            await this.duplex.reportTemplateApproval(template.template_id, template.version, { locale, status: update.status, ...(update.providerTemplateId !== undefined ? { provider_template_id: update.providerTemplateId } : {}) });
        }
    }

    /**
     * Brings the provider in line with the contract. Each template version of the channel the provider was never asked about is
     * submitted under the name this adapter derives, and its approval — asynchronous, so `pending` at first — is written to the runtime;
     * each one asked about is read again, so a state the webhook missed is found. A submission the provider refuses may be a template it
     * already holds (a report that was lost): its status is read before it is judged `rejected`. One that gets no answer is left for the next pass.
     * The contract's text is what is submitted: a template version is immutable, so the provider's copy and the contract's cannot diverge.
     */
    async syncTemplates(): Promise<void> {
        const { templates } = await this.duplex.templates();
        if (templates.length === 0) return;
        const graph = await this.config.graph();
        for (const template of templates) {
            const name = providerTemplateName(template.template_id, template.version);
            // A version with no category cannot be submitted: publish refuses it for this transport, so this is a stale row.
            const category = WHATSAPP_TEMPLATE_CATEGORIES.find((accepted) => accepted === template.category);
            if (category === undefined) continue;
            // The provider holds one template per locale the contract has a body in, each under the language code this adapter maps it to.
            for (const entry of template.locales) {
                const language = metaLanguageOf(entry.locale);
                if (language === undefined) continue;
                let answer = entry.submitted
                    ? await graph.templateStatus(name, language)
                    : await graph.submitTemplate({ name, language, category, body: entry.body, variables: template.variables });
                if (answer.outcome === 'refused' && !entry.submitted) answer = await graph.templateStatus(name, language);
                const report = answer.outcome === 'known'
                    ? { status: answer.status, provider_template_id: answer.providerTemplateId }
                    : answer.outcome === 'refused' || (answer.outcome === 'unknown_template' && !entry.submitted) ? { status: 'rejected' as const } : undefined;
                if (report === undefined) continue;
                if (entry.submitted && report.status === entry.approval) continue;
                await this.duplex.reportTemplateApproval(template.template_id, template.version, { locale: entry.locale, ...report });
            }
        }
    }

    async localeHintOf(recipientRef: string): Promise<PartyLocaleHint | null> {
        return (await this.config.parties.reachOf(recipientRef))?.localeHint ?? null;
    }

    /**
     * Leg 2 — the DirectiveSender the duplex client drives: resolve the user ID the party is now
     * reached at (edge store) and send to it via the Graph API, with the directive id as callback
     * data. An accepted send is attested by the PROVIDER (`channel_provider`), never the deployment
     * key — the honesty field (B.7). A party the edge holds no ID for is a refusal: nothing left.
     */
    async send(directive: ChannelDirectiveContent): Promise<DirectiveSendOutcome> {
        // A person written to through a `personal` field of a record, who may never have written to this channel: the address the
        // fetch opened is the only way to reach them, and no window is known for it, so only an approved template goes. A party that
        // wrote is reached at the user ID the edge holds, freeform inside its window.
        let to: WhatsAppRecipient;
        let inWindow: boolean;
        if (directive.recipient_address !== undefined) {
            to = { phone: directive.recipient_address };
            inWindow = false;
        } else {
            const reach = await this.config.parties.reachOf(directive.recipient_ref);
            if (reach === null) return { outcome: 'refused', attested_by: 'runtime' };
            to = { userId: reach.userId };
            inWindow = reach.lastInboundAt !== null && this.config.now().getTime() - reach.lastInboundAt.getTime() <= CUSTOMER_SERVICE_WINDOW_MS;
        }
        let sent: WhatsAppSendResult;
        if (inWindow) {
            sent = await (await this.config.graph()).sendText(to, directive.content, directive.id);
        } else {
            const template = directive.template;
            if (template === undefined) return { outcome: 'refused', attested_by: 'runtime', reason: 'outside_window' };
            // Approval is the runtime's, read at the fetch, of the locale it rendered: the provider is not asked per send, and a locale
            // not approved is never sent as another's approved template, because the body rendered is the one the evidence records.
            const language = metaLanguageOf(template.locale);
            if (template.approval !== 'approved' || language === undefined) return { outcome: 'refused', attested_by: 'runtime', reason: 'template_not_approved' };
            sent = await (await this.config.graph()).sendTemplate(to, { name: providerTemplateName(template.id, template.version), language, parameters: template.parameters }, directive.id);
        }
        switch (sent.outcome) {
        case 'accepted': return { outcome: 'accepted', provider_message_id: sent.messageId, attested_by: 'channel_provider' };
        case 'refused': return { outcome: 'refused', attested_by: 'channel_provider' };
        case 'unknown': return { outcome: 'unknown' };
        }
    }
}

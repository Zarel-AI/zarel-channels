// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The WhatsApp Cloud API's Graph client: the `WhatsAppGraphClient` port over the edge's egress proxy
 * (`@zarel-ai/egress-http`).
 *
 * Built per channel from what the tenant loaded on that channel — its own Meta app's access token and its
 * WhatsApp number's id, never one of Zarel's. The base URL (host and API version) is injected, so a test and a
 * drive point it at a stub. The access token is the one secret of the call: it is checked for a shape that
 * cannot break out of a header, and no value this module returns or throws holds it (a transport error's text
 * may name it, so an error is never read, only classified).
 *
 * THE OUTCOMES (the port's rule): `accepted` with the `wamid`; `refused` when the API answered a 4xx — it will
 * not deliver this; `unknown` for everything that does not say so — a timeout, a reset, a 429, a 5xx, an answer
 * it cannot read. The Cloud API takes no idempotency key, so an `unknown` send is never sent again.
 */
import type { EgressHttp } from '@zarel-ai/egress-http';
import type { WhatsAppGraphClient, WhatsAppRecipient, WhatsAppSendResult, WhatsAppTemplateAnswer, WhatsAppTemplateStatus } from './whatsapp-adapter.js';

export interface WhatsAppGraphClientOptions {
    readonly http: EgressHttp;
    /** The Graph API's versioned origin, e.g. `https://graph.facebook.com/v23.0`. */
    readonly baseUrl: string;
    /** The id of the WhatsApp number the messages are sent from: digits, and it is put in a URL path. */
    readonly phoneNumberId: string;
    /** The id of the WhatsApp Business Account that owns the templates: digits, and it is put in a URL path. */
    readonly wabaId: string;
    readonly accessToken: string;
}

/** The forms of the two credential values this client puts on the wire: the descriptor declares them too, so a value off them is refused when it is connected. */
export const PHONE_NUMBER_ID_FORM = '^[0-9]{1,32}$';
export const WABA_ID_FORM = '^[0-9]{1,32}$';
/** Printable, no whitespace: nothing here can end a header value. */
export const ACCESS_TOKEN_FORM = '^[\\x21-\\x7e]{1,2048}$';
const PHONE_NUMBER_ID = new RegExp(PHONE_NUMBER_ID_FORM);
const WABA_ID = new RegExp(WABA_ID_FORM);
const ACCESS_TOKEN_SHAPE = new RegExp(ACCESS_TOKEN_FORM);

/** The 4xx band the API answers when it will not do what was asked. A 429 is the one 4xx that says "later". */
const refusedBy = (status: number): boolean => status >= 400 && status < 500 && status !== 429;
/** A template call the API refuses as a verdict on the template. A 401 or 403 is the credential's (an expired token, a missing permission), which says nothing of the template and is tried again. */
const refusesTemplate = (status: number): boolean => refusedBy(status) && status !== 401 && status !== 403;

/** The `wamid` of an accepted send's answer, or undefined. */
function messageIdOf(body: string): string | undefined {
    let doc: unknown;
    try { doc = JSON.parse(body); } catch { return undefined; }
    if (typeof doc !== 'object' || doc === null) return undefined;
    const messages = (doc as Record<string, unknown>)['messages'];
    if (!Array.isArray(messages) || messages.length === 0) return undefined;
    const first: unknown = messages[0];
    const id = typeof first === 'object' && first !== null ? (first as Record<string, unknown>)['id'] : undefined;
    return typeof id === 'string' && id !== '' ? id : undefined;
}

/** What the provider calls each state of a template, as the four states the runtime keeps; one it has that no send is blocked by (a flag, a quality warning) is not here. */
const STATUSES: Readonly<Record<string, WhatsAppTemplateStatus>> = {
    APPROVED: 'approved',
    PENDING: 'pending',
    IN_APPEAL: 'pending',
    PENDING_DELETION: 'pending',
    PAUSED: 'paused',
    REJECTED: 'rejected',
    DISABLED: 'rejected',
};

/** The state a provider's name for it stands for, or undefined for one that changes nothing. */
export function templateStatusOf(providerStatus: unknown): WhatsAppTemplateStatus | undefined {
    return typeof providerStatus === 'string' && Object.prototype.hasOwnProperty.call(STATUSES, providerStatus.toUpperCase()) ? STATUSES[providerStatus.toUpperCase()] : undefined;
}

const recipientFields = (to: WhatsAppRecipient): Record<string, string> => ('userId' in to ? { recipient: to.userId } : { to: to.phone });

/** A template's text and each variable's example, in the form the provider takes named parameters. */
function submissionBody(t: { name: string; language: string; category: string; body: string; variables: ReadonlyArray<{ name: string; example?: string }> }): Record<string, unknown> {
    return {
        name: t.name,
        language: t.language,
        category: t.category.toUpperCase(),
        parameter_format: 'NAMED',
        components: [{
            type: 'BODY',
            text: t.body,
            ...(t.variables.length > 0 ? { example: { body_text_named_params: t.variables.map((v) => ({ param_name: v.name, example: v.example ?? v.name })) } } : {}),
        }],
    };
}

/** The first `data` entry of a templates answer, or undefined. */
function firstTemplate(body: string): Record<string, unknown> | undefined {
    let doc: unknown;
    try { doc = JSON.parse(body); } catch { return undefined; }
    if (typeof doc !== 'object' || doc === null) return undefined;
    const data = (doc as Record<string, unknown>)['data'];
    const first: unknown = Array.isArray(data) ? data[0] : undefined;
    return typeof first === 'object' && first !== null ? first as Record<string, unknown> : undefined;
}

/** What a provider's answer to a template submission or status read says. */
function templateAnswerOf(entry: Record<string, unknown> | undefined): WhatsAppTemplateAnswer {
    const status = templateStatusOf(entry?.['status']);
    const id = entry?.['id'];
    return status !== undefined && typeof id === 'string' && id !== '' ? { outcome: 'known', status, providerTemplateId: id } : { outcome: 'unknown' };
}

export function createWhatsAppGraphClient(options: WhatsAppGraphClientOptions): WhatsAppGraphClient {
    if (!PHONE_NUMBER_ID.test(options.phoneNumberId)) throw new Error('the phone number id is not a WhatsApp phone number id');
    if (!WABA_ID.test(options.wabaId)) throw new Error('the WhatsApp Business Account id is not an account id');
    if (!ACCESS_TOKEN_SHAPE.test(options.accessToken)) throw new Error('the access token is not a Graph API access token');
    const base = options.baseUrl.replace(/\/+$/, '');
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${options.accessToken}` };

    async function sendMessage(payload: Record<string, unknown>): Promise<WhatsAppSendResult> {
        let response;
        try {
            response = await options.http.send({ method: 'POST', url: `${base}/${options.phoneNumberId}/messages`, headers, body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }) });
        } catch {
            return { outcome: 'unknown' };
        }
        if (response.status === 200) {
            const messageId = messageIdOf(response.body);
            return messageId === undefined ? { outcome: 'unknown' } : { outcome: 'accepted', messageId };
        }
        return refusedBy(response.status) ? { outcome: 'refused' } : { outcome: 'unknown' };
    }

    return {
        sendText: async (to, text, callbackData) => await sendMessage({ ...recipientFields(to), type: 'text', text: { body: text }, biz_opaque_callback_data: callbackData }),
        sendTemplate: async (to, template, callbackData) => await sendMessage({
            ...recipientFields(to),
            type: 'template',
            template: {
                name: template.name,
                language: { code: template.language },
                components: template.parameters.length === 0 ? [] : [{ type: 'body', parameters: template.parameters.map((p) => ({ type: 'text', parameter_name: p.name, text: p.value })) }],
            },
            biz_opaque_callback_data: callbackData,
        }),
        async submitTemplate(template): Promise<WhatsAppTemplateAnswer> {
            let response;
            try {
                response = await options.http.send({ method: 'POST', url: `${base}/${options.wabaId}/message_templates`, headers, body: JSON.stringify(submissionBody(template)) });
            } catch {
                return { outcome: 'unknown' };
            }
            if (response.status === 200) {
                let doc: unknown;
                try { doc = JSON.parse(response.body); } catch { return { outcome: 'unknown' }; }
                return typeof doc === 'object' && doc !== null ? templateAnswerOf(doc as Record<string, unknown>) : { outcome: 'unknown' };
            }
            return refusesTemplate(response.status) ? { outcome: 'refused' } : { outcome: 'unknown' };
        },
        async templateStatus(name, language): Promise<WhatsAppTemplateAnswer> {
            let response;
            try {
                response = await options.http.send({ method: 'GET', url: `${base}/${options.wabaId}/message_templates?${new URLSearchParams({ name, language, fields: 'name,status,id,language' }).toString()}`, headers });
            } catch {
                return { outcome: 'unknown' };
            }
            if (response.status !== 200) return refusesTemplate(response.status) ? { outcome: 'refused' } : { outcome: 'unknown' };
            const entry = firstTemplate(response.body);
            return entry === undefined ? { outcome: 'unknown_template' } : templateAnswerOf(entry);
        },
    };
}

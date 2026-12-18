// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The channels edge's client of custody's `/internal/channels/edge/*`: which channels it serves, its own credential for each,
 * what verifies a webhook and what sends, and where a party is reached.
 *
 * This client keeps nothing: an answer is returned to its caller, and the caller's call is the only place it lives. A secret is never in
 * an error's message, and a refusal is told by custody's own status and code, never by guessing.
 */

import type { PartyLocaleHint as LocaleHint } from '@zarel-ai/channels';
import { custodyPost, type CustodyPostOptions, type EdgeCredential } from '@zarel-ai/edge-kit';

/** One channel custody holds the edge's credential for, and the transport it was connected for: names, never a credential. */
export interface EdgeScope {
    readonly tenant: string;
    readonly channel: string;
    readonly transport: string;
    /** When the credential was last written: a credential written again is another version of the same channel. */
    readonly version: string;
}

/** The transport's other declared credential fields (a number's id, a handshake's token), by name; empty for a transport that declares none. */
export type CredentialSettings = Readonly<Record<string, string>>;

/** The hint custody answers for a party, or null when it holds none; a shape that is neither is a fault of custody's. */
function localeHintOf(value: unknown): LocaleHint | null {
    if (value === null || value === undefined) return null;
    const hint = value as { kind?: unknown; value?: unknown };
    if ((hint.kind !== 'country' && hint.kind !== 'language') || typeof hint.value !== 'string' || hint.value === '') throw new CustodyRefusedError('fault', 200);
    return { kind: hint.kind, value: hint.value };
}

export interface BotRegistration {
    readonly botToken: string;
    readonly webhookSecret: string;
    readonly settings: CredentialSettings;
}

/** What verifies a delivery of the channel, and the provider's verification of its address. */
export interface WebhookCredential {
    readonly secret: string;
    /** What the provider presents when it verifies the webhook address (Meta's verify token), or null for a transport that has no such handshake. */
    readonly handshakeVerifier: string | null;
    readonly settings: CredentialSettings;
}

/** What calls the provider for the channel. */
export interface SendCredential {
    readonly token: string;
    readonly settings: CredentialSettings;
}

/** `settings` as custody answers it: an object of strings, or a fault. */
function settingsOf(value: unknown): CredentialSettings {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new CustodyRefusedError('fault', 200);
    const out: Record<string, string> = {};
    for (const [name, field] of Object.entries(value)) {
        if (typeof field !== 'string') throw new CustodyRefusedError('fault', 200);
        out[name] = field;
    }
    return out;
}

/** Why custody handed out nothing. `fault` is any answer custody does not define: no decision was made. */
export type CustodyRefusal = 'channel_not_connected' | 'edge_credential_unavailable' | 'party_not_found' | 'invalid_address' | 'not_provisioned' | 'fault';

export class CustodyRefusedError extends Error {
    constructor(readonly refusal: CustodyRefusal, readonly status: number) {
        super('custody handed out nothing');
        this.name = 'CustodyRefusedError';
    }
}

const REFUSALS: ReadonlySet<string> = new Set<CustodyRefusal>(['channel_not_connected', 'edge_credential_unavailable', 'party_not_found', 'invalid_address', 'not_provisioned']);
const BASE = '/internal/channels/edge';

export class CustodyClient {
    constructor(private readonly options: CustodyPostOptions) {}

    /** The channels custody holds a credential for: every channel this edge can serve. */
    async scopes(): Promise<readonly EdgeScope[]> {
        const { scopes } = await this.post('/scopes', {});
        if (!Array.isArray(scopes)) throw new CustodyRefusedError('fault', 200);
        return scopes.map((row: unknown) => {
            const { tenant, channel, transport, version } = (typeof row === 'object' && row !== null ? row : {}) as Record<string, unknown>;
            if (typeof tenant !== 'string' || tenant === '' || typeof channel !== 'string' || channel === '' || typeof transport !== 'string' || transport === '' || typeof version !== 'string' || version === '') throw new CustodyRefusedError('fault', 200);
            return { tenant, channel, transport, version };
        });
    }

    /** The edge's own credential for one channel, as custody's reconciler last stored it. */
    async edgeCredential(tenant: string, channel: string): Promise<EdgeCredential> {
        const { credential, expires_at: expiresAt } = await this.post('/credential', { tenant, channel });
        if (typeof credential !== 'string' || typeof expiresAt !== 'string') throw new CustodyRefusedError('fault', 200);
        return { credential, expires_at: expiresAt };
    }

    /** What verifies a provider's webhook for the channel: the secret it must present or sign with, the token it presents when it verifies the address, and the transport's settings. */
    async webhook(scope: EdgeScope): Promise<WebhookCredential> {
        const { webhook_secret: secret, handshake_verifier: handshakeVerifier, settings } = await this.post('/webhook', { tenant: scope.tenant, channel: scope.channel, transport: scope.transport });
        if (typeof secret !== 'string' || secret === '') throw new CustodyRefusedError('fault', 200);
        if (handshakeVerifier === null) return { secret, handshakeVerifier: null, settings: settingsOf(settings) };
        if (typeof handshakeVerifier !== 'string' || handshakeVerifier === '') throw new CustodyRefusedError('fault', 200);
        return { secret, handshakeVerifier, settings: settingsOf(settings) };
    }

    /** What calls the provider for the channel: the token that sends, and the transport's settings (a number's id), never a handshake's verifier. */
    async sendCredential(scope: EdgeScope): Promise<SendCredential> {
        const { bot_token: token, settings } = await this.post('/send', { tenant: scope.tenant, channel: scope.channel, transport: scope.transport });
        if (typeof token !== 'string' || token === '') throw new CustodyRefusedError('fault', 200);
        return { token, settings: settingsOf(settings) };
    }

    /** What registers the channel's webhook with the provider. */
    async registration(scope: EdgeScope): Promise<BotRegistration> {
        const { bot_token: botToken, webhook_secret: webhookSecret, settings } = await this.post('/registration', { tenant: scope.tenant, channel: scope.channel, transport: scope.transport });
        if (typeof botToken !== 'string' || botToken === '' || typeof webhookSecret !== 'string' || webhookSecret === '') throw new CustodyRefusedError('fault', 200);
        return { botToken, webhookSecret, settings: settingsOf(settings) };
    }

    /** A party reaches the channel: custody keys its ref, keeps where it is reached, and answers the ref. */
    async introduce(scope: EdgeScope, address: string): Promise<string> {
        const { party_ref: partyRef } = await this.post('/party/introduce', { tenant: scope.tenant, channel: scope.channel, transport: scope.transport, address });
        if (typeof partyRef !== 'string' || partyRef === '') throw new CustodyRefusedError('fault', 200);
        return partyRef;
    }

    /** A provider reports a user's address changed: the party keeps its ref and is reached at the new address. Answers whether anything changed. */
    async moved(scope: EdgeScope, previousAddress: string, address: string): Promise<boolean> {
        const { moved } = await this.post('/party/moved', { tenant: scope.tenant, channel: scope.channel, transport: scope.transport, previous_address: previousAddress, address });
        if (typeof moved !== 'boolean') throw new CustodyRefusedError('fault', 200);
        return moved;
    }

    /** The party wrote to the channel at `at`: custody keeps the latest. */
    async recordInbound(scope: EdgeScope, partyRef: string, at: Date, hint?: LocaleHint): Promise<void> {
        await this.post('/party/inbound', { tenant: scope.tenant, channel: scope.channel, party_ref: partyRef, at: at.toISOString(), ...(hint !== undefined ? { locale_hint_kind: hint.kind, locale_hint: hint.value } : {}) });
    }

    /** Where the party is reached and when it last wrote, or null when custody never recorded the party. */
    async reachOf(scope: EdgeScope, partyRef: string): Promise<{ readonly replyTo: string; readonly lastInboundAt: Date | null; readonly localeHint: LocaleHint | null } | null> {
        try {
            const { reply_to: replyTo, last_inbound_at: lastInbound, locale_hint: hint } = await this.post('/party/recipient', { tenant: scope.tenant, channel: scope.channel, party_ref: partyRef });
            if (typeof replyTo !== 'string' || replyTo === '') throw new CustodyRefusedError('fault', 200);
            if (lastInbound !== null && typeof lastInbound !== 'string') throw new CustodyRefusedError('fault', 200);
            const lastInboundAt = lastInbound === null || lastInbound === undefined ? null : new Date(lastInbound);
            if (lastInboundAt !== null && Number.isNaN(lastInboundAt.getTime())) throw new CustodyRefusedError('fault', 200);
            return { replyTo, lastInboundAt, localeHint: localeHintOf(hint) };
        } catch (error) {
            if (error instanceof CustodyRefusedError && error.refusal === 'party_not_found') return null;
            throw error;
        }
    }

    /** Where the party is reached, or null when custody never recorded it. */
    async recipientOf(scope: EdgeScope, partyRef: string): Promise<string | null> {
        return (await this.reachOf(scope, partyRef))?.replyTo ?? null;
    }

    private async post(path: string, payload: Record<string, string>): Promise<Record<string, unknown>> {
        const { status, body } = await custodyPost(this.options, `${BASE}${path}`, payload);
        if (status === 200) return body;
        const code = typeof body.error === 'string' ? body.error : '';
        throw new CustodyRefusedError(REFUSALS.has(code) ? (code as CustodyRefusal) : 'fault', status);
    }
}

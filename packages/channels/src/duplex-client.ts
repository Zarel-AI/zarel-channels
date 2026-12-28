// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0133 §B.0/§B.4 — the channel duplex client: a headless conversation client over
 * the @zarel-ai/sdk single governed ingress (QI-002 — no second path). One channel's
 * adapter drives BOTH legs through it:
 *   - Leg 1 (ingress): mint a party token for the inbound party, then post the message
 *     as a governed conversation turn.
 *   - Leg 2 (egress): subscribe to this channel's directives; on each, fetch the reply
 *     body, mark it `sending`, hand it to the adapter's transport `send`, and report what
 *     the send established (ack). The provider's own statuses come back through
 *     `reportProviderStatus`, by directive id.
 *
 * The SDK surface is described here as narrow STRUCTURAL interfaces so this module tests
 * without instantiating a real client; the concrete `Zarel` client satisfies them. Only
 * @zarel-ai/sdk types cross the boundary (the closed duplex surface).
 */
import { isChannelActionRefusal, type UndeliveredReason } from '@zarel-ai/channel-port';
import { ZarelAPIError, type ChannelDirectiveContent, type ChannelProviderStatus, type ChannelSendResult, type ChannelTemplateApproval, type ChannelTemplateState } from '@zarel-ai/sdk';

/** What a transport can say of a person's language: the kind its descriptor declares (`locale_hint`) and the value. Never an address. */
export interface PartyLocaleHint {
    readonly kind: 'country' | 'language';
    readonly value: string;
}

/** Teardown handle for an open egress subscription. */
export interface Subscription {
    close(): void;
}

/** The channel-credential SDK surface (the channel ops). */
export interface ChannelOpsClient {
    runtime: {
        channels: {
            mint(request: { party_ref: string }): Promise<{ token: string; expires_at: string }>;
            directive(directiveId: string): Promise<{ readonly recipient_ref: string }>;
            fetch(directiveId: string, hint?: PartyLocaleHint): Promise<ChannelDirectiveContent>;
            markSending(directiveId: string, leaseToken: string): Promise<unknown>;
            report(directiveId: string, leaseToken: string, result: ChannelSendResult): Promise<unknown>;
            providerStatus(directiveId: string, status: ChannelProviderStatus): Promise<unknown>;
            templates(): Promise<{ templates: ChannelTemplateState[] }>;
            templateApproval(templateId: string, version: number, report: { readonly locale: string; readonly status: ChannelTemplateApproval; readonly provider_template_id?: string }): Promise<unknown>;
            subscribe(onDirective: (event: { directive_id: string }) => void, options?: unknown): Subscription;
        };
    };
}

/** The edge-attestation of an inbound crossing (ADR-0133 §B.7), for the channel.ingress row. */
export interface ChannelAttestation {
    readonly signature_verified: boolean;
    readonly attested_by: 'runtime' | 'channel_provider';
    readonly provider_timestamp?: string;
    readonly channel_message_id?: string;
}

/** What the transport says of the person's language, as an action carries it to the runtime: both or neither. */
type ActionLocaleHint = { readonly locale_hint_kind?: PartyLocaleHint['kind']; readonly locale_hint?: string };

/**
 * A structured action of a party's (`POST /runtime/channels/actions`): `link` spends a link code, `approval_decision`
 * presses one of an approver's notice's actions by the token its button carried.
 */
export type PartyAction =
    | ({ readonly kind: 'link'; readonly code: string } & ActionLocaleHint)
    | ({ readonly kind: 'approval_decision'; readonly action: string } & ActionLocaleHint);

/**
 * What the runtime answered a party's action with: `taken` (linked, decided, or an approval counted) or `refused` with
 * its final answer, and in either case the sentence the adapter says back to the person, in their language. The adapter
 * authors none of it.
 */
export interface PartyActionAnswer {
    readonly outcome: 'taken' | 'refused';
    readonly text: string;
}

/** The party-token SDK surface (a governed turn as the anonymous party, and its structured actions). */
export interface PartyTurnClient {
    runtime: {
        channels: {
            /** A structured action of the party's, answered with the sentence to say back. */
            act(action: PartyAction, options: { idempotencyKey: string }): Promise<{ readonly text: string }>;
        };
        conversation: {
            /** The party's own sessions (the runtime scopes the list to its owner) and the opening of one: the runtime mints the key. */
            sessions: {
                list(params: { channel_name: string; status: 'active'; limit: number }): PromiseLike<ReadonlyArray<{ session_key: string }>>;
                create(input: { channel_name: string; rolesSnapshot: string[]; scope: 'runtime' }): Promise<{ session_key: string }>;
            };
            send(request: {
                message: string;
                session_key: string;
                idempotency_key?: string;
                channel_attestation?: ChannelAttestation;
            }, options?: { idempotencyKey?: string }): Promise<unknown>;
        };
    };
}

/**
 * What one send established, as the adapter knows it:
 *   - `accepted` — the provider took it (attested by the provider, with its message id);
 *   - `refused` — it did not leave, or the provider answered that it will not deliver it;
 *   - `unknown` — it left and no answer said whether the provider has it.
 * The adapter is the one that knows whether its request was written, so it decides; a THROW
 * is the case it could not classify, and is reported `unknown` — the send was handed over.
 */
export type DirectiveSendOutcome =
    | { readonly outcome: 'accepted'; readonly provider_message_id?: string; readonly attested_by: 'channel_provider' | 'runtime' }
    | { readonly outcome: 'refused'; readonly attested_by: 'channel_provider' | 'runtime'; readonly reason?: UndeliveredReason }
    | { readonly outcome: 'unknown' };

/**
 * The adapter's transport send: delivers the reply on the wire (e.g. the WhatsApp Graph API),
 * handing the provider the directive's id as the message's callback data, so the provider's own
 * statuses name the directive they settle.
 */
export interface DirectiveSender {
    send(directive: ChannelDirectiveContent): Promise<DirectiveSendOutcome>;
    /**
     * What the transport last said of the language of the party a directive is for, when its descriptor declares it can: the
     * fetch carries it, and the runtime maps it to a locale. The adapter never chooses the locale.
     */
    localeHintOf?(recipientRef: string): Promise<PartyLocaleHint | null>;
}

export interface ChannelDuplexClientDeps {
    readonly channelClient: ChannelOpsClient;
    /** Build a party-scoped client from a minted party token (per party). */
    readonly partyClientFor: (partyToken: string) => PartyTurnClient;
    /**
     * How often a send in flight re-marks its directive `sending`, which refreshes the lease. It must
     * be shorter than the runtime's channel lease (30 s, declared with `runtime."channels/directives"`
     * in `@zarel-ai/data-access`), or the sweep settles a send that is still in flight `unknown`.
     */
    readonly leaseRefreshMs?: number;
}

/** A third of the runtime's channel lease, so two refreshes can be lost before it expires. */
const DEFAULT_LEASE_REFRESH_MS = 10_000;

export class ChannelDuplexClient {
    constructor(private readonly deps: ChannelDuplexClientDeps) {}

    /**
     * Leg 1 — ingest an inbound message: mint a party token bound to `partyRef`, then
     * post the message as a governed turn in the party's session. Returns the minted token so
     * the caller can reuse it across a party's messages within its TTL. It returns once the
     * runtime kept the message (`202`), never waiting for the reply: the reply leaves
     * through egress, below, whenever the turn settles.
     *
     * The party's conversation is its newest active session on `channelName`, opened when it has none: a session key is minted by the runtime and
     * owned by the party, so the edge keeps none and asks for it each time. Two first messages of one party arriving together can each open one;
     * the later message reads the newest, and the earlier session is left to expire.
     *
     * `idempotencyKey` (ADR-0133 FR-C03) — an opaque token the adapter derives once from its
     * provider message id (`deriveIdempotencyKey`). It is sent as the `Idempotency-Key` header, which
     * is what dedupes: the runtime keeps the message under it, and a redelivery is answered with the
     * turn the first delivery kept. The same value rides the body as the delivery id the
     * `channel.ingress` record attests, which dedupes nothing. `attestation` (ADR-0133 §B.7) — the edge's
     * signature/attestation facts, forwarded so the runtime can build the channel.ingress
     * audit row. The duplex client stays transport-agnostic (it never computes or inspects
     * either). Omitted ⇒ the SDK keys the send itself, and no audit row on this turn without the attestation.
     */
    async ingest(input: {
        partyRef: string;
        channelName: string;
        message: string;
        idempotencyKey?: string;
        attestation?: ChannelAttestation;
    }): Promise<{ partyToken: string }> {
        const { token } = await this.deps.channelClient.runtime.channels.mint({ party_ref: input.partyRef });
        const conversation = this.deps.partyClientFor(token).runtime.conversation;
        const [open] = await conversation.sessions.list({ channel_name: input.channelName, status: 'active', limit: 1 });
        const sessionKey = open?.session_key ?? (await conversation.sessions.create({ channel_name: input.channelName, rolesSnapshot: [], scope: 'runtime' })).session_key;
        await conversation.send({
            message: input.message,
            session_key: sessionKey,
            ...(input.idempotencyKey !== undefined ? { idempotency_key: input.idempotencyKey } : {}),
            ...(input.attestation !== undefined ? { channel_attestation: input.attestation } : {}),
        }, input.idempotencyKey !== undefined ? { idempotencyKey: input.idempotencyKey } : {});
        return { partyToken: token };
    }

    /**
     * Leg 1, a structured action (channels §7): the party sent a link code, which its adapter found where its provider
     * puts one. Posted under the key the adapter derived from the provider's message id, so a redelivered message links
     * once. The code never becomes a turn: no model reads it, and it is kept nowhere.
     */
    async link(input: { partyRef: string; code: string; idempotencyKey: string; localeHint?: PartyLocaleHint }): Promise<PartyActionAnswer> {
        return await this.act(input.partyRef, { kind: 'link', code: input.code, ...hintOf(input.localeHint) }, input.idempotencyKey);
    }

    /**
     * Leg 1, a press (channels §6): the party pressed one of an approver's notice's actions, whose button carried
     * `action`, the token the notice's fetch answered. Posted under the key the adapter derived from the provider's id
     * of the press, so a press delivered again decides once.
     */
    async decide(input: { partyRef: string; action: string; idempotencyKey: string; localeHint?: PartyLocaleHint }): Promise<PartyActionAnswer> {
        return await this.act(input.partyRef, { kind: 'approval_decision', action: input.action, ...hintOf(input.localeHint) }, input.idempotencyKey);
    }

    /**
     * Mint the party's token and post its action. A refusal whose code is the runtime's final answer to an action
     * (`CHANNEL_ACTION_REFUSALS`) is answered with its sentence; anything else (a key whose write is still running, a
     * runtime that is down, no answer) is thrown, so the provider delivers the action again.
     */
    private async act(partyRef: string, action: PartyAction, idempotencyKey: string): Promise<PartyActionAnswer> {
        const { token } = await this.deps.channelClient.runtime.channels.mint({ party_ref: partyRef });
        try {
            const answered = await this.deps.partyClientFor(token).runtime.channels.act(action, { idempotencyKey });
            return { outcome: 'taken', text: answered.text };
        } catch (err) {
            if (err instanceof ZarelAPIError && err.status < 500 && isChannelActionRefusal(err.code)) return { outcome: 'refused', text: err.reason };
            throw err;
        }
    }

    /**
     * Leg 2 — start egress: subscribe to this channel's directives (server-side filtered),
     * and for each, fetch=claim the body, mark it `sending`, hand it to `sender`, and report
     * what the send established: `accepted`, `failed` (the provider refused it — terminal, never
     * redelivered) or `unknown` (it left with no answer — never re-sent; the provider's status
     * settles it). Never a silent drop.
     */
    startEgress(sender: DirectiveSender, onError?: (err: unknown) => void): Subscription {
        return this.deps.channelClient.runtime.channels.subscribe((event) => {
            void this.deliver(event.directive_id, sender).catch((err) => onError?.(err));
        });
    }

    /**
     * Deliver one directive: claim it by fetching, mark it `sending`, hand it to `sender`, and report what the send established.
     * `startEgress` calls it per frame; an edge that also reads the claimable list calls it per directive it lists.
     */
    async deliver(directiveId: string, sender: DirectiveSender): Promise<void> {
        // A fetch failure (a live lease — another instance's, or this one's own when an earlier
        // fetch's answer was lost — or a directive no longer pending) is left to propagate: it belongs
        // to that lease / the next sweep, and is not ours to report. There is deliberately no catch here — one that only rethrows says the
        // same thing to a reader and something weaker to every tool.
        const channels = this.deps.channelClient.runtime.channels;
        // A transport that can give a hint of the person's language is asked for it before the fetch, which renders the body in a locale it may decide.
        const hint = sender.localeHintOf === undefined ? null : await sender.localeHintOf((await channels.directive(directiveId)).recipient_ref);
        const directive: ChannelDirectiveContent = hint === null ? await channels.fetch(directiveId) : await channels.fetch(directiveId, hint);
        // From here a lost lease is never re-sent: the provider may have the message. A refused
        // mark (the lease is not this claim's) propagates, and nothing is sent. Every transition
        // presents this claim's own lease, so one the SDK sends again after a later claim is refused
        // rather than taken as that claim's.
        const lease = directive.lease_token;
        await channels.markSending(directive.id, lease);
        // While the provider has not answered, the lease is kept alive by marking `sending` again —
        // the holder's refresh — so a slow send is not settled `unknown` under it. A refresh that
        // fails changes nothing here: the report says what the send established either way.
        const refresh = setInterval(() => {
            void channels.markSending(directive.id, lease).catch(() => undefined);
        }, this.deps.leaseRefreshMs ?? DEFAULT_LEASE_REFRESH_MS);
        let sent: DirectiveSendOutcome;
        try {
            sent = await sender.send(directive);
        } catch (sendErr) {
            // The adapter could not say what happened, after the send was handed over.
            await channels.report(directive.id, lease, { status: 'unknown', attested_by: 'runtime' }).catch(() => undefined);
            throw sendErr;
        } finally {
            clearInterval(refresh);
        }
        await channels.report(directive.id, lease, resultOf(sent));
    }

    /**
     * A provider's own status for a message an adapter sent, by the directive id the provider
     * echoed as callback data. It settles a send that left with no answer; for any other
     * directive the runtime changes nothing.
     */
    async reportProviderStatus(directiveId: string, status: ChannelProviderStatus): Promise<void> {
        await this.deps.channelClient.runtime.channels.providerStatus(directiveId, status);
    }

    /** The channel's live templates, each with the approval the runtime holds for it. */
    async templates(): Promise<{ templates: ChannelTemplateState[] }> {
        return await this.deps.channelClient.runtime.channels.templates();
    }

    /** The provider's state of one template version, written to the runtime. A state: reported again it writes the same. */
    async reportTemplateApproval(templateId: string, version: number, report: { readonly locale: string; readonly status: ChannelTemplateApproval; readonly provider_template_id?: string }): Promise<void> {
        await this.deps.channelClient.runtime.channels.templateApproval(templateId, version, report);
    }
}

/** A locale hint as an action carries it, or nothing. */
function hintOf(hint: PartyLocaleHint | undefined): ActionLocaleHint {
    return hint === undefined ? {} : { locale_hint_kind: hint.kind, locale_hint: hint.value };
}

/** The report a send outcome makes. */
function resultOf(sent: DirectiveSendOutcome): ChannelSendResult {
    switch (sent.outcome) {
    case 'accepted':
        return {
            status: 'accepted',
            ...(sent.provider_message_id !== undefined ? { provider_message_id: sent.provider_message_id } : {}),
            attested_by: sent.attested_by,
        };
    case 'refused':
        return { status: 'failed', attested_by: sent.attested_by, ...(sent.reason !== undefined ? { reason: sent.reason } : {}) };
    case 'unknown':
        return { status: 'unknown', attested_by: 'runtime' };
    }
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * @zarel-ai/channel-port — the duplex channel-adapter port (ADR-0133).
 *
 * What a BYO gateway author imports: transport descriptor + address-namespace
 * schemas, the PartyRef pseudonymizer, the ChannelAdapter port, and the wire
 * DTOs of the channel operations (mint / subscribe / fetch / sending / report / provider-status).
 */

export {
    PARTY_REF_PATTERN,
    PartyRefSchema,
    derivePartyRef,
    lengthPrefixed,
} from './party-ref.js';
export type { PartyRef } from './party-ref.js';
export {
    IDEMPOTENCY_KEY_PATTERN,
    IDEMPOTENCY_KEY_MESSAGE,
    IdempotencyKeySchema,
    deriveIdempotencyKey,
} from './idempotency.js';
export type { IdempotencyKey } from './idempotency.js';

export {
    AddressNamespaceSchema,
    CanonicalizationVectorSchema,
    NamespaceIdSchema,
    assertNamespaceVectors,
} from './namespaces.js';
export type {
    AddressNamespace,
    CanonicalizationVector,
    VectorFailure,
    VectorResult,
} from './namespaces.js';

export {
    AttestedBySchema,
    AudienceSchema,
    CarriesSchema,
    carriesActions,
    fitText,
    CredentialFieldRoleSchema,
    credentialRoleIsSecret,
    CredentialFieldSchema,
    DeliveryKindSchema,
    DeliveryConstraintClassSchema,
    EgressModeSchema,
    InitiationSchema,
    LocaleHintKindSchema,
    MessageIdShapeSchema,
    TransportDescriptorSchema,
    TemplateFieldSchema,
    type TemplateField,
    TransportIdSchema,
    UNDELIVERED_REASONS,
    UndeliveredReasonSchema,
} from './descriptor.js';
export type {
    DeliveryKind,
    LocaleHintKind,
    UndeliveredReason,
    TransportDescriptor,
    CredentialField,
    CredentialFieldRole,
} from './descriptor.js';

export { ApprovalNoticePhaseSchema, ChannelActionAuditSchema, ChannelEgressAuditSchema, ChannelNameSchema, ChannelIngressAuditSchema, ContentRefSchema, DeliveryModeSchema, DirectiveApprovalNoticeSchema, DirectiveCorrelationSchema, DirectiveSchema, DirectiveTemplateRefSchema, LocaleHintQuerySchema, LocaleHintValueSchema, MintRequestSchema, NonAddressStringSchema, ProviderStatusSchema, SendingRequestSchema, SendReportSchema, SendResultSchema, SendResultStatusSchema, TemplateApprovalReportSchema, TemplateApprovalSchema } from './wire.js';
export type {
    ApprovalNoticePhase,
    ChannelActionAudit,
    ChannelEgressAudit,
    Directive,
    SendResult,
    SendResultStatus,
    TemplateApproval,
} from './wire.js';

export type { ChannelAdapter, InboundMessage, WindowState } from './adapter.js';

export { APPROVAL_ACTION_TOKEN_BYTES, ApprovalActionTokenSchema, ApprovalNoticeActionSchema, ApprovalVerdictSchema } from './approval-action.js';
export type { ApprovalNoticeAction, ApprovalVerdict } from './approval-action.js';
export { CHAINED_PRESS_REFUSALS, CHANNEL_ACTION_REFUSALS, isChannelActionRefusal } from './party-action.js';
export type { ChainedPressRefusal, ChannelActionRefusal } from './party-action.js';

export {
    CHANNEL_BINDING_ENTITY,
    CHANNEL_BINDING_KEY_FIELD,
    CHANNEL_BINDING_STATUS_FIELD,
    CHANNEL_BINDING_VERIFIED_AT_FIELD,
    CHANNEL_BINDING_METHOD_FIELD,
    CHANNEL_BINDING_UNVERIFIED,
    CHANNEL_BINDING_VERIFIED,
    CHANNEL_BINDING_CHANNEL_FIELD,
    CHANNEL_BINDING_PARTY_FIELD,
    CHANNEL_BINDING_USER_FIELD,
    CHANNEL_LINK_ROLE,
    CHANNEL_VERIFICATION_ROLE,
    CHANNEL_BINDING_LINK_METHOD,
    parseChannelLinkCode,
    ChannelLinkCodeSchema,
    isLinkableTransport,
    CHANNEL_BINDING_KEY_INDEX,
    channelBindingKey,
    CHANNEL_BINDING_VOCABULARY,
    CHANNEL_LINK_VOCABULARY,
} from './binding.js';

export {
    API_CHANNEL,
    CLI_CHANNEL,
    PRINCIPAL_DIRECT_CHANNELS,
    ZAREL_PRINCIPAL_NAMESPACE,
} from './principal.js';

export {
    BROWSER_SESSION_NAMESPACE,
    DESK_CHANNEL,
    canonicalizeBrowserSession,
} from './browser-session.js';

export {
    SOURCE_ADDRESS_NAMESPACE,
    canonicalizeSourceAddress,
    deriveSourceRef,
} from './source-address.js';

export {
    PRINCIPAL_DIRECT_TRANSPORT,
    WEB_SESSION_TRANSPORT,
    resolveBuiltinChannel,
} from './builtin-channels.js';
export type { BuiltinChannel } from './builtin-channels.js';

export {
    PRINCIPAL_DIRECT_DESCRIPTOR,
    WEB_SESSION_DESCRIPTOR,
    resolveBuiltinTransport,
    isInlineTransport,
    createTransportResolver,
    createDeliveryKindResolver,
} from './builtin-transports.js';

export type { DeliveryFailure, DeliveryMessage, DeliveryOutcome, DeliveryTransport } from './delivery.js';
export { EMAIL_NAMESPACE, EMAIL_ADDRESS_NAMESPACE, canonicalizeEmail } from './email.js';
export { WHATSAPP_USER_ID_NAMESPACE, WHATSAPP_USER_ID_ADDRESS_NAMESPACE, canonicalizeWhatsAppUserId } from './whatsapp-user-id.js';
export { TELEGRAM_USER_ID_NAMESPACE, TELEGRAM_USER_ID_ADDRESS_NAMESPACE, canonicalizeTelegramUserId } from './telegram-user-id.js';
export { canonicalizeAddress } from './canonicalize-address.js';
export { countryOfPhone } from './phone-country.js';

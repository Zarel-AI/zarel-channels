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

export { ChannelEgressAuditSchema, ChannelNameSchema, ChannelIngressAuditSchema, ContentRefSchema, DeliveryModeSchema, DirectiveCorrelationSchema, DirectiveSchema, DirectiveTemplateRefSchema, LocaleHintQuerySchema, MintRequestSchema, NonAddressStringSchema, ProviderStatusSchema, SendingRequestSchema, SendReportSchema, SendResultSchema, SendResultStatusSchema, TemplateApprovalReportSchema, TemplateApprovalSchema } from './wire.js';
export type {
    ChannelEgressAudit,
    Directive,
    SendResult,
    SendResultStatus,
    TemplateApproval,
} from './wire.js';

export type { ChannelAdapter, InboundMessage, WindowState } from './adapter.js';

export {
    CHANNEL_BINDING_ENTITY,
    CHANNEL_BINDING_KEY_FIELD,
    CHANNEL_BINDING_STATUS_FIELD,
    CHANNEL_BINDING_VERIFIED_AT_FIELD,
    CHANNEL_BINDING_METHOD_FIELD,
    CHANNEL_BINDING_UNVERIFIED,
    CHANNEL_BINDING_VERIFIED,
    channelBindingKey,
    CHANNEL_BINDING_VOCABULARY,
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

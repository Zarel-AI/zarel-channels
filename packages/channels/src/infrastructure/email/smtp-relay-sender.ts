// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * Sends a tenant's `message` effect over the tenant's own SMTP relay: the `DirectiveSender` the channels edge drives.
 *
 * The credential is asked of custody at the moment of the send and kept nowhere. The recipient is the address the runtime hands
 * the adapter in transit at the fetch; a directive that names a party and no address is refused, because this transport receives
 * nothing and so knows no party. The template's first line is the subject, the rest the body.
 *
 * What SMTP reports is that the relay accepted the message, never that it was delivered. The relay's message id is `<id@host>`,
 * address-shaped, so it is not reported (`docs/policies/channels.md` §4).
 */
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import type { ChannelDirectiveContent } from '@zarel-ai/sdk';
import type { DirectiveSender, DirectiveSendOutcome } from '../../duplex-client.js';
import { createSmtpTransport } from './smtp-transport.js';

/** The tenant's relay, as custody hands it over at a send. */
export interface SmtpRelayCredential {
    readonly host: string;
    readonly port: number;
    readonly user: string;
    readonly password: string;
    readonly from: string;
}

/** The port that speaks TLS from the first byte; any other starts in the clear and upgrades when the relay offers it. */
const IMPLICIT_TLS_PORT = 465;
const TIMEOUT_MS = 15_000;
const SUBJECT_MAX = 200;

/** The first line of a rendered body is its subject; a body of one line is its own subject. */
export function splitSubject(content: string): { readonly subject: string; readonly text: string } {
    const body = content.replace(/^\s+/, '');
    const at = body.indexOf('\n');
    const first = (at === -1 ? body : body.slice(0, at)).trim().slice(0, SUBJECT_MAX);
    const rest = at === -1 ? body : body.slice(at + 1).replace(/^\s*\n/, '');
    return { subject: first === '' ? 'Message' : first, text: rest };
}

/** What a tenant's relay may never be: this host, the deployment's network, or a cloud metadata address. */
const INTERNAL = new BlockList();
for (const [net, prefix, family] of [
    ['0.0.0.0', 8, 'ipv4'], ['10.0.0.0', 8, 'ipv4'], ['100.64.0.0', 10, 'ipv4'], ['127.0.0.0', 8, 'ipv4'], ['169.254.0.0', 16, 'ipv4'],
    ['172.16.0.0', 12, 'ipv4'], ['192.0.0.0', 24, 'ipv4'], ['192.168.0.0', 16, 'ipv4'], ['198.18.0.0', 15, 'ipv4'], ['224.0.0.0', 4, 'ipv4'], ['240.0.0.0', 4, 'ipv4'],
    ['::', 128, 'ipv6'], ['::1', 128, 'ipv6'], ['fc00::', 7, 'ipv6'], ['fe80::', 10, 'ipv6'], ['ff00::', 8, 'ipv6'],
] as const) INTERNAL.addSubnet(net, prefix, family);
/** `::ffff:a.b.c.d` is the IPv4 address a.b.c.d. */
const V4_MAPPED = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i;

const isInternal = (address: string): boolean => {
    const mapped = V4_MAPPED.exec(address)?.[1];
    const ip = mapped ?? address;
    return INTERNAL.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
};

export class SmtpRelaySender implements DirectiveSender {
    constructor(private readonly credential: () => Promise<SmtpRelayCredential>) {}

    async send(directive: ChannelDirectiveContent): Promise<DirectiveSendOutcome> {
        if (directive.recipient_address === undefined) return { outcome: 'refused', attested_by: 'runtime', reason: 'no_prior_contact' };
        const relay = await this.credential();
        if (!Number.isInteger(relay.port) || relay.port < 1 || relay.port > 65_535 || relay.host === '' || relay.from === '') {
            return { outcome: 'refused', attested_by: 'runtime', reason: 'provider_refused' };
        }
        // The tenant chose this host: it is resolved and judged here, and the connection goes to the address judged, never to a
        // second resolution of the name, so the tenant cannot aim the edge at the deployment's own network.
        let address: string;
        try {
            const resolved = await lookup(relay.host, { all: true });
            const first = resolved[0];
            if (first === undefined || resolved.some((r) => isInternal(r.address))) return { outcome: 'refused', attested_by: 'runtime', reason: 'provider_refused' };
            address = first.address;
        } catch {
            return { outcome: 'refused', attested_by: 'runtime', reason: 'provider_refused' };
        }
        const transport = createSmtpTransport({
            host: address,
            tlsServername: relay.host,
            requireTls: relay.user !== '',
            port: relay.port,
            secure: relay.port === IMPLICIT_TLS_PORT,
            user: relay.user === '' ? null : relay.user,
            password: relay.user === '' ? null : relay.password,
            from: relay.from,
            timeoutMs: TIMEOUT_MS,
        });
        const { subject, text } = splitSubject(directive.content);
        const outcome = await transport.send(directive.recipient_address, { fromName: directive.channel_name, subject, text });
        if (outcome.ok) return { outcome: 'accepted', attested_by: 'runtime' };
        // A reply code is the relay's verdict: it did not take the message. Anything else (a timeout, a reset) may have left after the
        // message was written, and a send that may have left is never sent again.
        const answered = outcome.failure.kind === 'permanent' || outcome.failure.reason.startsWith('smtp ');
        return answered ? { outcome: 'refused', attested_by: 'runtime', reason: 'provider_refused' } : { outcome: 'unknown' };
    }
}

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * Email delivery over SMTP (ADR-0148 D6), on nodemailer: one transport per process, configured by
 * the deployment (`ZAREL_SMTP_*`), read here and nowhere in the runtime.
 *
 * A failure is classified, never described: SMTP's 4xx and a connection or timeout fault are
 * `transient`, a 5xx is `permanent`, and the reason carries the class and code only — a server's
 * reply text can quote the recipient, so it is not repeated.
 */
import nodemailer from 'nodemailer';
import {
    DeliveryKindSchema,
    EMAIL_NAMESPACE,
    canonicalizeEmail,
    type DeliveryFailure,
    type DeliveryMessage,
    type DeliveryOutcome,
    type DeliveryTransport,
} from '@zarel-ai/channel-port';

export interface SmtpConfig {
    readonly host: string;
    readonly port: number;
    /** TLS from the first byte (465). Otherwise STARTTLS when the server offers it. */
    readonly secure: boolean;
    readonly user: string | null;
    readonly password: string | null;
    /** The envelope sender and the From address; the display name is the application's, per message. */
    readonly from: string;
    /** Refuse a session that does not upgrade to TLS (STARTTLS stripped) rather than send the credential in the clear. */
    readonly requireTls?: boolean;
    /** The name the certificate must match when `host` is an address already resolved and judged by the caller. */
    readonly tlsServername?: string;
    /** Milliseconds to connect, greet and wait on the socket. */
    readonly timeoutMs: number;
}

/** What nodemailer reports on a failed send, as far as classification reads it. */
interface SendError {
    readonly code?: unknown;
    readonly responseCode?: unknown;
}

export function classifySendError(error: unknown): DeliveryFailure {
    const e = (typeof error === 'object' && error !== null ? error : {}) as SendError;
    const response = typeof e.responseCode === 'number' ? e.responseCode : null;
    const code = typeof e.code === 'string' ? e.code : null;
    if (response !== null) {
        return { kind: response >= 500 ? 'permanent' : 'transient', reason: `smtp ${response}${code === null ? '' : ` ${code}`}` };
    }
    // No reply code: the message never reached a server's verdict. Only an envelope nodemailer
    // itself refuses (no valid recipient) will fail again; anything else is worth another try.
    return { kind: code === 'EENVELOPE' ? 'permanent' : 'transient', reason: code ?? 'unknown' };
}

export function createSmtpTransport(config: SmtpConfig): DeliveryTransport {
    const transporter = nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        ...(config.requireTls === true ? { requireTLS: true } : {}),
        ...(config.tlsServername === undefined ? {} : { tls: { servername: config.tlsServername } }),
        ...(config.user === null ? {} : { auth: { user: config.user, pass: config.password ?? '' } }),
        connectionTimeout: config.timeoutMs,
        greetingTimeout: config.timeoutMs,
        socketTimeout: config.timeoutMs,
    });
    return {
        kind: DeliveryKindSchema.parse('email'),
        namespace: EMAIL_NAMESPACE,
        canonicalize: canonicalizeEmail,
        send: async (address: string, message: DeliveryMessage): Promise<DeliveryOutcome> => {
            try {
                const info = await transporter.sendMail({
                    from: { name: message.fromName, address: config.from },
                    to: address,
                    subject: message.subject,
                    text: message.text,
                    ...(message.html === undefined ? {} : { html: message.html }),
                });
                return { ok: true, messageId: String(info.messageId) };
            } catch (error) {
                return { ok: false, failure: classifySendError(error) };
            }
        },
    };
}

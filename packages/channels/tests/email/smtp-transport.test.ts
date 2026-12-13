// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0148 D6 — the email delivery transport: it sends, it classifies a failure without repeating the
 * address, and a deployment without SMTP configuration delivers no email at all.
 */
import { createSmtpTransport, classifySendError } from '../../src/infrastructure/email/smtp-transport';
import { installedDeliveries } from '../../src/installed-deliveries';
import { INSTALLED_TRANSPORTS } from '../../src/installed-transports';
import { startSmtpSink, type SmtpSink } from './smtp-sink';

const MESSAGE = { fromName: 'Fintech Credit', subject: 'Tu código', text: 'Tu código es 123456.' };

function transportTo(port: number): ReturnType<typeof createSmtpTransport> {
    return createSmtpTransport({ host: '127.0.0.1', port, secure: false, user: null, password: null, from: 'no-reply@zarel.test', timeoutMs: 2_000 });
}

describe('the SMTP transport', () => {
    let sink: SmtpSink | undefined;
    afterEach(async () => { await sink?.close(); sink = undefined; });

    it('delivers a message from the application to the address', async () => {
        sink = await startSmtpSink();
        const outcome = await transportTo(sink.port).send('ana@example.com', MESSAGE);
        expect(outcome).toEqual({ ok: true, messageId: expect.any(String) });
        expect(sink.received).toHaveLength(1);
        expect(sink.received[0]!.to).toEqual(['RCPT TO:<ana@example.com>']);
        expect(sink.received[0]!.data).toContain('From: Fintech Credit <no-reply@zarel.test>');
        expect(sink.received[0]!.data).toContain('Tu c=C3=B3digo es 123456.');
    });

    it('a recipient the server refuses is a permanent failure that does not repeat the address', async () => {
        sink = await startSmtpSink({ refuseRecipientWith: '550 5.1.1 <ana@example.com>: no such user' });
        const outcome = await transportTo(sink.port).send('ana@example.com', MESSAGE);
        expect(outcome.ok).toBe(false);
        if (outcome.ok) return;
        expect(outcome.failure.kind).toBe('permanent');
        expect(outcome.failure.reason).not.toContain('ana');
        expect(outcome.failure.reason).not.toContain('example.com');
    });

    it('a server that is not there is a transient failure', async () => {
        sink = await startSmtpSink();
        const port = sink.port;
        await sink.close();
        sink = undefined;
        const outcome = await transportTo(port).send('ana@example.com', MESSAGE);
        expect(outcome).toEqual({ ok: false, failure: { kind: 'transient', reason: expect.any(String) } });
    });

    it('a 4xx reply is transient, a 5xx permanent, an unknown fault transient', () => {
        expect(classifySendError({ responseCode: 451, code: 'EENVELOPE' }).kind).toBe('transient');
        expect(classifySendError({ responseCode: 552 }).kind).toBe('permanent');
        expect(classifySendError({ code: 'EENVELOPE' }).kind).toBe('permanent');
        expect(classifySendError(new Error('boom'))).toEqual({ kind: 'transient', reason: 'unknown' });
    });

    it('canonicalizes in the email namespace, and refuses what is not an address', () => {
        const smtp = transportTo(1);
        expect(smtp.kind).toBe('email');
        expect(smtp.canonicalize(' Ana@Example.com ')).toBe('ana@example.com');
        expect(smtp.canonicalize('not an address')).toBeNull();
    });
});

describe('installedDeliveries', () => {
    it('is empty without SMTP configuration: the deployment delivers no email', () => {
        expect(installedDeliveries({}).size).toBe(0);
        expect(installedDeliveries({ ZAREL_SMTP_HOST: '  ' }).size).toBe(0);
    });

    it('delivers email when configured', () => {
        const set = installedDeliveries({ ZAREL_SMTP_HOST: 'mailpit', ZAREL_SMTP_PORT: '1025', ZAREL_SMTP_FROM: 'no-reply@zarel.local' });
        expect([...set.keys()]).toEqual(['email']);
    });

    it('refuses to start on an incomplete or malformed configuration', () => {
        expect(() => installedDeliveries({ ZAREL_SMTP_HOST: 'mailpit' })).toThrow(/ZAREL_SMTP_FROM/);
        expect(() => installedDeliveries({ ZAREL_SMTP_HOST: 'mailpit', ZAREL_SMTP_FROM: 'a@b.c', ZAREL_SMTP_PORT: 'x' })).toThrow(/PORT/);
        expect(() => installedDeliveries({ ZAREL_SMTP_HOST: 'mailpit', ZAREL_SMTP_FROM: 'a@b.c', ZAREL_SMTP_SECURE: 'yes' })).toThrow(/SECURE/);
    });

    it('every kind it can deliver has an installed descriptor that carries deliveries of that kind', () => {
        const set = installedDeliveries({ ZAREL_SMTP_HOST: 'mailpit', ZAREL_SMTP_FROM: 'no-reply@zarel.local' });
        for (const kind of set.keys()) {
            expect(INSTALLED_TRANSPORTS.some((d) => d.carries.includes('delivery') && d.delivery_kind === kind)).toBe(true);
        }
    });
});

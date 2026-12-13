// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { SMTP_RELAY_DESCRIPTOR } from '../../src/infrastructure/email/smtp-relay-descriptor.js';
import { SmtpRelaySender, splitSubject } from '../../src/infrastructure/email/smtp-relay-sender.js';
import { INSTALLED_TRANSPORTS } from '../../src/installed-transports.js';

describe('the tenant SMTP relay transport', () => {
    it('is installed, carries notifications alone and reaches people by email', () => {
        expect(INSTALLED_TRANSPORTS).toContain(SMTP_RELAY_DESCRIPTOR);
        expect(SMTP_RELAY_DESCRIPTOR.carries).toEqual(['notification']);
        expect(SMTP_RELAY_DESCRIPTOR.delivery_kind).toBeUndefined();
        expect(SMTP_RELAY_DESCRIPTOR.reachable_by).toEqual(['email']);
    });

    it('takes the first line of a body as its subject', () => {
        expect(splitSubject('Hello\n\nBody line')).toEqual({ subject: 'Hello', text: 'Body line' });
        expect(splitSubject('Only')).toEqual({ subject: 'Only', text: 'Only' });
    });

    it('refuses a directive with no address, and never asks for the credential', async () => {
        const credential = jest.fn();
        const sender = new SmtpRelaySender(credential);
        const out = await sender.send({ id: 'd', lease_token: 'l', channel_name: 'mail', recipient_ref: 'p', content_ref: 'c', delivery_mode: 'freeform', correlation: { session_key: 's', turn_seq: 1 }, content: 'x' });
        expect(out).toEqual({ outcome: 'refused', attested_by: 'runtime', reason: 'no_prior_contact' });
        expect(credential).not.toHaveBeenCalled();
    });

    it.each(['127.0.0.1', 'localhost', '169.254.169.254', '10.1.2.3', '::1', '::ffff:10.0.0.1'])('refuses a relay host that is the deployment\'s own network: %s', async (host) => {
        const sender = new SmtpRelaySender(async () => ({ host, port: 25, user: 'u', password: 'p', from: 'a@b.co' }));
        const out = await sender.send({ id: 'd', lease_token: 'l', channel_name: 'mail', recipient_ref: 'p', content_ref: 'c', delivery_mode: 'freeform', correlation: { session_key: 's', turn_seq: 1 }, content: 'x', recipient_address: 'to@example.com' });
        expect(out).toEqual({ outcome: 'refused', attested_by: 'runtime', reason: 'provider_refused' });
    });

    it('gives a body that opens blank a subject', () => {
        expect(splitSubject('\n\nHi\nthere').subject).toBe('Hi');
        expect(splitSubject('  \n').subject).toBe('Message');
    });
});

// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/** The Telegram transport is installed, keyed by its own namespace, and carries conversations only. */
import { TELEGRAM_USER_ID_NAMESPACE } from '@zarel-ai/channel-port';
import { INSTALLED_TRANSPORTS } from '../../src/installed-transports';
import { TELEGRAM_BOT_DESCRIPTOR } from '../../src/infrastructure/telegram/telegram-descriptor';

describe('the Telegram bot transport descriptor', () => {
    it('is in the installed set exactly once', () => {
        expect(INSTALLED_TRANSPORTS.filter((d) => d.transport === TELEGRAM_BOT_DESCRIPTOR.transport)).toEqual([TELEGRAM_BOT_DESCRIPTOR]);
    });

    it('keys a party by the telegram-user-id namespace and carries conversations only, text delivered by directive', () => {
        expect(TELEGRAM_BOT_DESCRIPTOR.namespace).toBe(TELEGRAM_USER_ID_NAMESPACE);
        expect(TELEGRAM_BOT_DESCRIPTOR.carries).toEqual(['conversation']);
        expect(TELEGRAM_BOT_DESCRIPTOR.delivery_kind).toBeUndefined();
        expect(TELEGRAM_BOT_DESCRIPTOR.egress_mode).toBe('directive');
    });
});

describe('the credential a tenant connects its bot with', () => {
    it('is a token and a secret custody generates', () => {
        expect(TELEGRAM_BOT_DESCRIPTOR.credential).toEqual([{ field: 'bot_token', role: 'token' }, { field: 'webhook_secret', role: 'generated_verifier' }]);
    });
});

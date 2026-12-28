// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/** The Telegram transport is installed, keyed by its own namespace, and carries conversations only. */
import { APPROVAL_ACTION_TOKEN_BYTES, TELEGRAM_USER_ID_NAMESPACE, carriesActions } from '@zarel-ai/channel-port';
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

describe('the actions a message carries', () => {
    it('are buttons whose data Telegram carries back, at most 64 bytes, which an action token fits', () => {
        expect(TELEGRAM_BOT_DESCRIPTOR.actions).toEqual({ kind: 'buttons', max_data_bytes: 64 });
        expect(carriesActions(TELEGRAM_BOT_DESCRIPTOR)).toBe(true);
        // A token is its bytes in base64url: 4 characters per 3 bytes, unpadded.
        expect(Math.ceil((APPROVAL_ACTION_TOKEN_BYTES * 4) / 3)).toBeLessThanOrEqual(TELEGRAM_BOT_DESCRIPTOR.actions?.max_data_bytes ?? 0);
    });

    it('ride a message of at most 4096 characters, the Bot API\'s bound on a sent and an edited text', () => {
        expect(TELEGRAM_BOT_DESCRIPTOR.max_text_length).toBe(4096);
    });
});

describe('the credential a tenant connects its bot with', () => {
    it('is a token and a secret custody generates', () => {
        expect(TELEGRAM_BOT_DESCRIPTOR.credential).toEqual([{ field: 'bot_token', role: 'token' }, { field: 'webhook_secret', role: 'generated_verifier' }]);
    });
});

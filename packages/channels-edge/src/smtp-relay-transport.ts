// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * The tenant's own SMTP relay as the channels edge runs it for one channel: it sends and receives nothing. A webhook at its
 * address is refused as unreadable, and there is no provider to register with: `register` only checks that custody can hand the
 * credential over. The credential is asked of custody at each send.
 */

import { SmtpRelaySender } from '@zarel-ai/channels';
import type { ChannelTransport, DeliveryVerdict, TransportFactory } from './transport.js';

export const smtpRelay: TransportFactory = ({ scope, custody }) => {
    const transport: ChannelTransport = {
        handleWebhook: (): Promise<DeliveryVerdict> => Promise.resolve('unreadable'),
        sender: new SmtpRelaySender(async () => {
            const { token, settings } = await custody.sendCredential(scope);
            // A setting custody sealed always holds (the descriptor's forms are asked at the write): one that is absent is a fault, and
            // the sender refuses the send rather than guess it.
            return {
                host: settings['host'] ?? '',
                port: Number(settings['port'] ?? Number.NaN),
                user: settings['user'] ?? '',
                password: token,
                from: settings['from'] ?? '',
            };
        }),
        register: async (): Promise<'registered' | 'refused' | 'unknown'> => {
            await custody.sendCredential(scope);
            return 'registered';
        },
    };
    return transport;
};

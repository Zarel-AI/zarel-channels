// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * A minimal SMTP server for the adapter's suite: it speaks just enough (EHLO, MAIL, RCPT, DATA, QUIT)
 * to receive a message, and can be told to refuse the recipient with a given reply.
 */
import { createServer, type Server, type Socket } from 'node:net';

export interface Received {
    readonly from: string;
    readonly to: readonly string[];
    readonly data: string;
}

export interface SmtpSink {
    readonly port: number;
    readonly received: Received[];
    close(): Promise<void>;
}

export async function startSmtpSink(options: { readonly refuseRecipientWith?: string } = {}): Promise<SmtpSink> {
    const received: Received[] = [];
    const sockets = new Set<Socket>();
    const server: Server = createServer((socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        let from = '';
        let to: string[] = [];
        let inData = false;
        let data = '';
        let buffer = '';
        const reply = (line: string): void => { socket.write(`${line}\r\n`); };
        reply('220 sink ESMTP');
        socket.on('data', (chunk) => {
            buffer += chunk.toString('utf8');
            let at: number;
            while ((at = buffer.indexOf('\r\n')) >= 0) {
                const line = buffer.slice(0, at);
                buffer = buffer.slice(at + 2);
                if (inData) {
                    if (line === '.') {
                        inData = false;
                        received.push({ from, to, data });
                        from = ''; to = []; data = '';
                        reply('250 queued as sink-1');
                    } else {
                        data += `${line.startsWith('..') ? line.slice(1) : line}\n`;
                    }
                    continue;
                }
                const verb = line.slice(0, 4).toUpperCase();
                if (verb === 'EHLO' || verb === 'HELO') reply('250 sink');
                else if (verb === 'MAIL') { from = line; reply('250 ok'); }
                else if (verb === 'RCPT') {
                    if (options.refuseRecipientWith !== undefined) reply(options.refuseRecipientWith);
                    else { to.push(line); reply('250 ok'); }
                } else if (verb === 'DATA') { inData = true; reply('354 go'); }
                else if (verb === 'QUIT') { reply('221 bye'); socket.end(); }
                else if (verb === 'RSET') { from = ''; to = []; reply('250 ok'); }
                else reply('502 not implemented');
            }
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('the sink has no port');
    return {
        port: address.port,
        received,
        close: async (): Promise<void> => {
            for (const s of sockets) s.destroy();
            await new Promise<void>((resolve) => server.close(() => resolve()));
        },
    };
}

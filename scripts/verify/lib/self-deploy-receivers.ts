/**
 * Stand-in receivers for the outside alerts (verify-self-deploy and the unit tests): an HTTP push endpoint and a
 * plain SMTP server (EHLO, MAIL, RCPT, DATA, QUIT; no TLS, no AUTH: the runner refuses to send a password without
 * TLS, which the unit tests check too). Each records what arrived.
 */
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createServer as createNetServer, type Server as NetServer } from 'node:net';
import type { AddressInfo } from 'node:net';

export interface PushReceiver {
  readonly url: string;
  readonly received: { readonly headers: Record<string, string | string[] | undefined>; readonly body: unknown }[];
  /** Answer with this status (a push service having a bad minute). */
  status: number;
  close(): Promise<void>;
}

export async function pushReceiver(): Promise<PushReceiver> {
  const received: PushReceiver['received'][number][] = [];
  const state = { status: 200 };
  const server: HttpServer = createHttpServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (c: Buffer) => chunks.push(c));
    request.on('end', () => {
      if (state.status < 300) {
        let body: unknown;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
        } catch {
          body = Buffer.concat(chunks).toString('utf8');
        }
        received.push({ headers: request.headers, body });
      }
      response.writeHead(state.status);
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${String(port)}/alerts`,
    received,
    get status() {
      return state.status;
    },
    set status(value: number) {
      state.status = value;
    },
    close: () =>
      new Promise((resolve) =>
        server.close(() => {
          resolve();
        }),
      ),
  };
}

export interface SmtpReceiver {
  readonly port: number;
  readonly messages: { readonly from: string; readonly to: readonly string[]; readonly data: string }[];
  close(): Promise<void>;
}

export async function smtpReceiver(): Promise<SmtpReceiver> {
  const messages: SmtpReceiver['messages'][number][] = [];
  const server: NetServer = createNetServer((socket) => {
    socket.setEncoding('utf8');
    let buffer = '';
    let from = '';
    let to: string[] = [];
    let inData = false;
    let data: string[] = [];
    const write = (line: string): void => {
      socket.write(`${line}\r\n`);
    };
    write('220 stand-in ESMTP');
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      let index = buffer.indexOf('\r\n');
      while (index !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            messages.push({ from, to, data: data.join('\r\n') });
            data = [];
            write('250 queued');
          } else {
            data.push(line.startsWith('..') ? line.slice(1) : line);
          }
        } else {
          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            write('250-stand-in');
            write('250 8BITMIME');
          } else if (upper.startsWith('MAIL FROM:')) {
            from = line.slice(10).replace(/[<>]/g, '').trim();
            to = [];
            write('250 ok');
          } else if (upper.startsWith('RCPT TO:')) {
            to.push(line.slice(8).replace(/[<>]/g, '').trim());
            write('250 ok');
          } else if (upper === 'DATA') {
            inData = true;
            write('354 go ahead');
          } else if (upper === 'QUIT') {
            write('221 bye');
            socket.end();
          } else {
            write('502 not here');
          }
        }
        index = buffer.indexOf('\r\n');
      }
    });
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    messages,
    close: () =>
      new Promise((resolve) =>
        server.close(() => {
          resolve();
        }),
      ),
  };
}

/** The text body of a message the runner sent (base64, as `buildMessage` writes it). */
export function messageText(data: string): { readonly subject: string; readonly body: string } {
  const [head = '', ...rest] = data.split('\r\n\r\n');
  const subject = /^Subject: (.*)$/m.exec(head)?.[1] ?? '';
  return { subject, body: Buffer.from(rest.join('').replace(/\s+/g, ''), 'base64').toString('utf8') };
}

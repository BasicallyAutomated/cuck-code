/**
 * A minimal SMTP submission client on Node's own `net`/`tls` (no dependency): EHLO, STARTTLS when asked, AUTH PLAIN,
 * one message, QUIT. Enough to reach a mailbox directly when the app's server (and its mailer) is down.
 */
import { connect as netConnect, type Socket } from 'node:net';
import { connect as tlsConnect, type TLSSocket } from 'node:tls';
import { randomBytes } from 'node:crypto';

export interface SmtpOptions {
  readonly host: string;
  readonly port: number;
  readonly security: 'tls' | 'starttls' | 'none';
  readonly user?: string;
  readonly password?: string;
  readonly from: string;
  readonly to: readonly string[];
  readonly allowSelfSigned: boolean;
  readonly timeoutMs?: number;
}

/** Reads SMTP replies line by line; a reply ends at a line whose 4th character is a space. */
class ReplyReader {
  private buffer = '';
  private waiters: ((reply: { code: number; text: string }) => void)[] = [];
  private lines: string[] = [];
  private failure: Error | null = null;
  private failWaiters: ((error: Error) => void)[] = [];

  attach(socket: Socket | TLSSocket): void {
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      this.buffer += chunk;
      let index = this.buffer.indexOf('\r\n');
      while (index !== -1) {
        const line = this.buffer.slice(0, index);
        this.buffer = this.buffer.slice(index + 2);
        this.lines.push(line);
        if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) {
          const reply = { code: Number(line.slice(0, 3)), text: this.lines.join('\n') };
          this.lines = [];
          const waiter = this.waiters.shift();
          this.failWaiters.shift();
          waiter?.(reply);
        }
        index = this.buffer.indexOf('\r\n');
      }
    });
  }

  fail(error: Error): void {
    this.failure = error;
    for (const reject of this.failWaiters.splice(0)) reject(error);
    this.waiters = [];
  }

  next(): Promise<{ code: number; text: string }> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiters.push(resolve);
      this.failWaiters.push(reject);
    });
  }
}

const header = (value: string): string => value.replace(/[\r\n]+/g, ' ');

/** The message body: CRLF lines, dot-stuffed, 7-bit safe headers, UTF-8 text. */
export function buildMessage(from: string, to: readonly string[], subject: string, body: string, now: Date): string {
  const id = `${randomBytes(12).toString('hex')}@cc-deploy`;
  const encodedSubject = /^[\x20-\x7e]*$/.test(subject)
    ? header(subject)
    : `=?UTF-8?B?${Buffer.from(header(subject), 'utf8').toString('base64')}?=`;
  const lines = [
    `From: ${header(from)}`,
    `To: ${to.map(header).join(', ')}`,
    `Subject: ${encodedSubject}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${id}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...(Buffer.from(body, 'utf8')
      .toString('base64')
      .match(/.{1,76}/g) ?? []),
  ];
  return lines.map((line) => (line.startsWith('.') ? `.${line}` : line)).join('\r\n');
}

export async function sendMail(options: SmtpOptions, subject: string, body: string): Promise<void> {
  const timeout = options.timeoutMs ?? 20_000;
  const reader = new ReplyReader();
  let socket: Socket | TLSSocket = await new Promise((resolve, reject) => {
    const s =
      options.security === 'tls'
        ? tlsConnect(
            {
              host: options.host,
              port: options.port,
              servername: options.host,
              rejectUnauthorized: !options.allowSelfSigned,
            },
            () => {
              resolve(s);
            },
          )
        : netConnect({ host: options.host, port: options.port }, () => {
            resolve(s);
          });
    s.once('error', reject);
  });
  const onError = (error: Error): void => {
    reader.fail(error);
  };
  socket.on('error', onError);
  socket.setTimeout(timeout, () => {
    socket.destroy(new Error('SMTP timed out'));
  });
  reader.attach(socket);
  const write = (line: string): void => {
    socket.write(`${line}\r\n`);
  };
  const expect = async (codes: readonly number[], what: string): Promise<string> => {
    const reply = await reader.next();
    if (!codes.includes(reply.code)) throw new Error(`SMTP ${what}: ${reply.text.slice(0, 200)}`);
    return reply.text;
  };
  try {
    await expect([220], 'greeting');
    write('EHLO cc-deploy');
    let ehlo = await expect([250], 'EHLO');
    if (options.security === 'starttls') {
      if (!/STARTTLS/i.test(ehlo)) throw new Error('SMTP server does not offer STARTTLS');
      write('STARTTLS');
      await expect([220], 'STARTTLS');
      socket.removeListener('error', onError);
      socket.removeAllListeners('data');
      const plain = socket;
      socket = await new Promise<TLSSocket>((resolve, reject) => {
        const s = tlsConnect(
          { socket: plain, servername: options.host, rejectUnauthorized: !options.allowSelfSigned },
          () => {
            resolve(s);
          },
        );
        s.once('error', reject);
      });
      socket.on('error', onError);
      reader.attach(socket);
      write('EHLO cc-deploy');
      ehlo = await expect([250], 'EHLO');
    }
    if (options.user !== undefined && options.password !== undefined) {
      if (options.security === 'none') throw new Error('SMTP: refusing to send a password without TLS');
      const token = Buffer.from(`\0${options.user}\0${options.password}`, 'utf8').toString('base64');
      write(`AUTH PLAIN ${token}`);
      await expect([235], 'AUTH');
    }
    write(`MAIL FROM:<${options.from}>`);
    await expect([250], 'MAIL FROM');
    for (const to of options.to) {
      write(`RCPT TO:<${to}>`);
      await expect([250, 251], 'RCPT TO');
    }
    write('DATA');
    await expect([354], 'DATA');
    socket.write(`${buildMessage(options.from, options.to, subject, body, new Date())}\r\n.\r\n`);
    await expect([250], 'message');
    write('QUIT');
    await expect([221], 'QUIT').catch(() => '');
  } finally {
    socket.destroy();
  }
}

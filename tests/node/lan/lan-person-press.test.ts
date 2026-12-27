/**
 * The LAN gateway and the person's press (hub API 2.3, server/core/auth/person-press.ts): a page signed in with the
 * page password carries the press key to the engine (its presses on hub cards are the person's); a loopback peer
 * without a session (a script on this machine), an open page and a forged header never do.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { carriesPersonPress, PERSON_PRESS_HEADER } from '../../../server/core/auth/person-press.ts';
import { createGateway } from '../../../server/core/lan/gateway.ts';
import { hashPassword } from '../../../server/core/lan/password.ts';

const TOKEN = 'launch-token-launch-token-launch-token';
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });
}

/** A stand-in engine: records whether each request carried this process's press key (and any header by that name). */
async function engine(): Promise<{ url: string; seen: { press: boolean; header: boolean }[] }> {
  const seen: { press: boolean; header: boolean }[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    seen.push({ press: carriesPersonPress(req.headers), header: req.headers[PERSON_PRESS_HEADER] !== undefined });
    res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
  });
  const port = await listen(server);
  cleanups.push(
    () =>
      new Promise<void>((done) =>
        server.close(() => {
          done();
        }),
      ),
  );
  return { url: `http://127.0.0.1:${String(port)}`, seen };
}

async function gateway(engineUrl: string, hash: string | null): Promise<string> {
  const g = createGateway({ engineUrl, engineToken: TOKEN, passwordHash: () => hash, appName: 'Acme Code' });
  const port = await g.listen('127.0.0.1', 0);
  cleanups.push(() => g.close());
  return `http://127.0.0.1:${String(port)}`;
}

describe('the LAN gateway and the person’s press', () => {
  it('adds the press key for a page signed in with the password, never for a peer without a session', async () => {
    const e = await engine();
    const base = await gateway(e.url, await hashPassword('hunter2-hunter2'));
    const signedIn = await fetch(`${base}/__lan/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'hunter2-hunter2' }),
    });
    expect(signedIn.status).toBe(204);
    const cookie = (signedIn.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    expect((await fetch(`${base}/v1/settings`, { headers: { cookie } })).status).toBe(200);
    // A loopback peer is let in without the password (the app itself), but it is no signed-in page.
    expect((await fetch(`${base}/v1/settings`)).status).toBe(200);
    // A forged press header from a client is dropped (every `x-cuck-*` a client sends is).
    await fetch(`${base}/v1/settings`, { headers: { [PERSON_PRESS_HEADER]: 'f'.repeat(64) } });
    expect(e.seen).toEqual([
      { press: true, header: true },
      { press: false, header: false },
      { press: false, header: false },
    ]);
  });

  it('never adds it on an open page (no password: anyone on the network, or a script, could press)', async () => {
    const e = await engine();
    const base = await gateway(e.url, null);
    expect((await fetch(`${base}/v1/settings`)).status).toBe(200);
    expect(e.seen).toEqual([{ press: false, header: false }]);
  });
});

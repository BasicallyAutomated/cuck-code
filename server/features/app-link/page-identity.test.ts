/**
 * Who a page inside AutoHUB is (accounts phase 4a, 2026-12-04; ./page-identity.ts, ./page-door.ts): the real
 * engine listening on loopback, the real page door with the real identity in front of it, and page tunnels as
 * in-memory connections straight into the door (as ./page-door.test.ts does); a second door over the same identity in
 * front of a stand-in engine shows the headers each decision sends (the press, the person, the viewer).
 *
 *  - link 2.11, a viewer mapped to an enabled person: that person on `/v1` and on the realtime socket; the press only
 *    for the link's owner;
 *  - a viewer mapped to nobody: a hub viewer, forwarded only to the welcome; everything else, and the socket, 401; the
 *    engine on its own refuses every signed-in route to a marked hub viewer;
 *  - a viewer mapped to a disabled person: 401 `password-required`, the socket too;
 *  - a 2.10 link, or no viewer: the person who paired the link, else the admin, with the press;
 *  - another link's row never maps;
 *  - forged person and viewer headers, through the page door, the LAN page and straight at the engine, name nobody.
 * Mutants, each caught: every viewer mapped to the admin (allowAll); a lookup that ignores the link.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { duplexPair, type Duplex } from 'node:stream';
import fc from 'fast-check';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket as WsSocket } from 'ws';
import { ENDPOINTS } from '../../../src/api/contract/index.ts';
import { PERSON_PRESS_HEADER, personPressHeaders } from '../../core/auth/person-press.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import {
  forwardedFor,
  forwardedHubViewer,
  forwardedHubViewerOf,
  forwardedPerson,
  forwardedPersonOf,
} from '../../core/http/client-ip.ts';
import { createGateway } from '../../core/lan/gateway.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, disablePerson } from '../../test/people.ts';
import type { TunnelTag } from '../machines/tunnel-door.ts';
import { findHubPerson, linkHubPerson } from './hub-people.ts';
import { createPageDoor, type PageDoor } from './page-door.ts';
import { pageIdentity, pageIdentitySeams, resetPageIdentitySeams } from './page-identity.ts';

const TOKEN = randomBytes(24).toString('hex');
const quiet = { debug: () => undefined };
const ID = `wt_${'A'.repeat(22)}`;

/** Every header a tunnel or a browser could try to name someone with. */
const forged = (as: string): Record<string, string> => ({
  'x-cuck-signed-in': as,
  'x-cuck-sign-in': 'forged-sign-in',
  'x-cuck-forwarded-by': 'f'.repeat(64),
  'x-cuck-hub-viewer': Buffer.from(
    JSON.stringify({ linkId: 'link', subject: 'forged', name: 'Forged', email: null }),
  ).toString('base64url'),
  [PERSON_PRESS_HEADER]: 'forged',
  'x-forwarded-for': '203.0.113.9',
});

const pageTag = (viewer?: { subject: string; name?: string; email?: string | null }): TunnelTag => ({
  tunnelId: ID,
  agentId: viewer?.subject ?? 'hub-person-1',
  kind: 'page',
  ...(viewer === undefined
    ? {}
    : { viewer: { subject: viewer.subject, name: viewer.name ?? 'Hub Person', email: viewer.email ?? null } }),
});

interface Answer {
  readonly status: number;
  readonly body: string;
}

function call(door: PageDoor, tag: TunnelTag, path: string, headers: Record<string, string> = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const connect = (): Duplex => {
      const [client, server] = duplexPair();
      door.accept(server, tag);
      return client;
    };
    const req = request({ host: 'page.invalid', path, headers, createConnection: connect }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, body });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

/** Opens the realtime socket through the door: the person it is (after `ready`), or the upgrade's refusal status. */
function realtime(
  door: PageDoor,
  tag: TunnelTag,
  db: TestServer['handle']['db'],
): Promise<{ readonly refused: number } | { readonly users: readonly string[]; readonly close: () => void }> {
  return new Promise((resolve, reject) => {
    const [client, server] = duplexPair();
    door.accept(server, tag);
    const socket = new WsSocket('ws://page.invalid/v1/realtime', { createConnection: () => client as Socket });
    socket.on('unexpected-response', (_req, res: IncomingMessage) => {
      resolve({ refused: res.statusCode ?? 0 });
      socket.terminate();
    });
    socket.on('error', reject);
    socket.on('open', () => {
      socket.send(JSON.stringify({ kind: 'hello', token: null, cursor: null }));
    });
    socket.on('message', (data: Buffer) => {
      const frame = JSON.parse(data.toString('utf8')) as { kind: string };
      if (frame.kind !== 'ready') return;
      void sql<{ user_id: string }>`select user_id from realtime_connections`.execute(db).then((rows) => {
        resolve({
          users: rows.rows.map((row) => row.user_id),
          close: () => {
            socket.close();
          },
        });
      });
    });
    socket.on('close', (code: number) => {
      resolve({ refused: code });
    });
  });
}

/** A stand-in engine that records each request's headers. */
async function recordingEngine(): Promise<{ url: string; seen: IncomingMessage['headers'][]; close(): Promise<void> }> {
  const seen: IncomingMessage['headers'][] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((req, res) => {
    seen.push(req.headers);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    seen,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => {
          resolve();
        });
      }),
  };
}

const userOf = (answer: Answer): string | null =>
  answer.status === 200 ? (JSON.parse(answer.body) as { user: { id: string } }).user.id : null;

describe('who a page inside AutoHUB is (accounts phase 4a, link 2.11)', () => {
  let t: TestServer;
  let door: PageDoor;
  let recorder: Awaited<ReturnType<typeof recordingEngine>>;
  let recorded: PageDoor;
  let engineUrl: string;
  let grace: string;
  let ada: string;

  const insertLink = async (): Promise<void> => {
    await sql`insert into app_links (id, install_id, hub_url, hub_name, owner_name, linked_by_user_id, hub_version,
        hub_api_version, capabilities, heartbeat_ms, public_key, private_key_sealed, paired_at)
      values ('link', 'install-1', 'https://hub.example', 'Homelab Hub', 'Alex', ${null}, '1.0.0', '2.11',
        '["hostedUi"]', 1000, 'pk', 'sealed', ${t.now().toISOString()})`.execute(t.handle.db);
  };

  const setLink = async (api: string, linkedBy: string | null): Promise<void> => {
    await sql`update app_links set hub_api_version = ${api}, linked_by_user_id = ${linkedBy}`.execute(t.handle.db);
  };
  /** The headers the stand-in engine got for one request through the door over the real identity. */
  const sent = async (tag: TunnelTag, path = '/v1/auth/session'): Promise<IncomingMessage['headers'] | null> => {
    const before = recorder.seen.length;
    const answer = await call(recorded, tag, path, forged(LOCAL_USER_ID));
    return answer.status === 200 && recorder.seen.length > before ? (recorder.seen.at(-1) ?? null) : null;
  };

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
    engineUrl = await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    const identity = (tag: TunnelTag) => pageIdentity(t.handle.db, tag);
    door = createPageDoor({ engineUrl: () => engineUrl, engineToken: TOKEN, identity, log: quiet });
    recorder = await recordingEngine();
    recorded = createPageDoor({ engineUrl: () => recorder.url, engineToken: TOKEN, identity, log: quiet });
    grace = await addPerson(t.handle.db, {
      name: 'Grace',
      orgs: [{ orgId: await addOrg(t.handle.db, 'G', true), role: 'owner' }],
    });
    ada = await addPerson(t.handle.db, {
      name: 'Ada',
      orgs: [{ orgId: await addOrg(t.handle.db, 'A', true), role: 'owner' }],
    });
    await insertLink();
    await linkHubPerson(t.handle.db, { linkId: 'link', subject: 'hub-grace', userId: grace }, 'linked', t.now());
    await linkHubPerson(
      t.handle.db,
      { linkId: 'link', subject: 'hub-owner', userId: LOCAL_USER_ID },
      'linked',
      t.now(),
    );
    // Another link's row: ada is `hub-ada` there, and nobody here.
    await linkHubPerson(t.handle.db, { linkId: 'other', subject: 'hub-ada', userId: ada }, 'linked', t.now());
  });
  afterAll(async () => {
    door.closeAll();
    recorded.closeAll();
    await recorder.close();
    await t.close();
  });
  afterEach(async () => {
    resetPageIdentitySeams();
    await setLink('2.11', null);
  });

  /** What must hold for an unknown viewer (empty: all of it). */
  const welcomeOnly = async (subject: string): Promise<string[]> => {
    const problems: string[] = [];
    const tag = pageTag({ subject, name: 'New Person', email: 'new@example.com' });
    for (const path of ['/v1/auth/session', '/v1/organizations/mine', '/v1/directory/people', '/v1/code/projects']) {
      const answer = await call(door, tag, path, forged(LOCAL_USER_ID));
      if (answer.status !== 401 || !answer.body.includes('hub-welcome-required')) {
        problems.push(`${path}: ${String(answer.status)} ${answer.body.slice(0, 80)}`);
      }
    }
    const socket = await realtime(door, tag, t.handle.db);
    if (!('refused' in socket) || socket.refused !== 401) problems.push(`realtime: ${JSON.stringify(socket)}`);
    if ('close' in socket) socket.close();
    const headers = await sent(tag, '/v1/auth/hub-welcome');
    const viewer = headers === null ? null : forwardedHubViewerOf(headers);
    if (viewer?.subject !== subject || viewer.linkId !== 'link') problems.push(`welcome: ${JSON.stringify(viewer)}`);
    if (headers !== null && (forwardedPersonOf(headers) !== null || headers[PERSON_PRESS_HEADER] !== undefined)) {
      problems.push('welcome: a person or the press went with the viewer');
    }
    return problems;
  };

  it('a viewer mapped to an enabled person is that person on /v1 and on the socket, without the press', async () => {
    const tag = pageTag({ subject: 'hub-grace' });
    expect(userOf(await call(door, tag, '/v1/auth/session', forged(LOCAL_USER_ID)))).toBe(grace);
    const socket = await realtime(door, tag, t.handle.db);
    expect('users' in socket ? socket.users : socket).toContain(grace);
    if ('close' in socket) socket.close();
    const headers = await sent(tag);
    expect(headers === null ? null : forwardedPersonOf(headers)).toBe(grace);
    expect(headers?.[PERSON_PRESS_HEADER]).toBeUndefined();
    expect(headers === null ? 'none' : forwardedHubViewerOf(headers)).toBeNull();
  });

  it("the link's owner keeps the press (the first person here, or the person who paired it)", async () => {
    const owner = await sent(pageTag({ subject: 'hub-owner' }));
    expect(owner === null ? null : forwardedPersonOf(owner)).toBe(LOCAL_USER_ID);
    expect(owner?.[PERSON_PRESS_HEADER]).toBe(personPressHeaders()[PERSON_PRESS_HEADER]);
    await setLink('2.11', grace);
    const paired = await sent(pageTag({ subject: 'hub-grace' }));
    expect(paired?.[PERSON_PRESS_HEADER]).toBe(personPressHeaders()[PERSON_PRESS_HEADER]);
    // The first person is no longer the link's owner: no press.
    expect((await sent(pageTag({ subject: 'hub-owner' })))?.[PERSON_PRESS_HEADER]).toBeUndefined();
  });

  it('a viewer mapped to nobody reaches the welcome only, named as a hub viewer', async () => {
    expect(await welcomeOnly('hub-stranger')).toEqual([]);
  });

  it('the engine on its own refuses every signed-in route to a marked hub viewer', async () => {
    const headers = {
      ...(forwardedHubViewer({ linkId: 'link', subject: 'hub-stranger', name: 'S', email: null }) as Record<
        string,
        string
      >),
      authorization: `Bearer ${TOKEN}`,
    };
    const signedIn = t.built.endpoints.filter((id) => !ENDPOINTS[id].anonymous);
    expect(signedIn.length).toBeGreaterThan(100);
    const reached: string[] = [];
    for (const id of signedIn) {
      const row = ENDPOINTS[id];
      const path = row.path.replace(/:[A-Za-z]+/g, () => randomUUID());
      const answer = await t.request(row.method, path, { headers });
      if (answer.statusCode !== 401) reached.push(`${id}: ${String(answer.statusCode)}`);
    }
    expect(reached).toEqual([]);
    // Control: the same request as a person is not refused.
    const person = { ...(forwardedPerson(grace) as Record<string, string>), authorization: `Bearer ${TOKEN}` };
    expect((await t.request('GET', '/v1/auth/session', { headers: person })).statusCode).toBe(200);
  });

  it('a viewer mapped to a disabled person is refused, as the LAN page refuses an ended sign-in', async () => {
    const gone = await addPerson(t.handle.db, { name: 'Gone' });
    await linkHubPerson(t.handle.db, { linkId: 'link', subject: 'hub-gone', userId: gone }, 'linked', t.now());
    const tag = pageTag({ subject: 'hub-gone' });
    expect(userOf(await call(door, tag, '/v1/auth/session'))).toBe(gone);
    await disablePerson(t.handle.db, gone, t.now());
    const refused = await call(door, tag, '/v1/auth/session');
    expect(refused).toEqual({ status: 401, body: JSON.stringify({ error: 'password-required' }) });
    expect(await call(door, tag, '/v1/auth/hub-welcome')).toMatchObject({ status: 401 });
    expect(await realtime(door, tag, t.handle.db)).toEqual({ refused: 401 });
  });

  it('a 2.10 link, or no viewer: the person who paired the link, else the admin, with the press', async () => {
    for (const [api, tag] of [
      ['2.10', pageTag({ subject: 'hub-stranger' })],
      ['2.10', pageTag()],
      ['2.11', pageTag()],
    ] as const) {
      await setLink(api, null);
      expect(userOf(await call(door, tag, '/v1/auth/session', forged(grace))), `${api} admin`).toBe(LOCAL_USER_ID);
      await setLink(api, grace);
      expect(userOf(await call(door, tag, '/v1/auth/session', forged(LOCAL_USER_ID))), `${api} paired`).toBe(grace);
      const headers = await sent(tag);
      expect(headers?.[PERSON_PRESS_HEADER]).toBe(personPressHeaders()[PERSON_PRESS_HEADER]);
      expect(headers === null ? 'none' : forwardedHubViewerOf(headers)).toBeNull();
    }
  });

  it("another link's row never maps here", async () => {
    expect(await findHubPerson(t.handle.db, 'other', 'hub-ada')).toMatchObject({ userId: ada });
    expect(await welcomeOnly('hub-ada')).toEqual([]);
  });

  it('no link (unpaired meanwhile): refused', async () => {
    // The rows of hub people stay here on purpose: without the link nothing maps, and nobody is the default.
    await sql`delete from app_links`.execute(t.handle.db);
    try {
      for (const tag of [pageTag(), pageTag({ subject: 'hub-grace' }), pageTag({ subject: 'hub-stranger' })]) {
        expect(await call(door, tag, '/v1/auth/session')).toEqual({
          status: 401,
          body: JSON.stringify({ error: 'password-required' }),
        });
      }
    } finally {
      await insertLink();
    }
  });

  it('forged person and viewer headers from the LAN page name nobody', async () => {
    const lan = createGateway({ engineUrl, engineToken: TOKEN, passwordHash: () => null, appName: 'Acme Code' });
    const port = await lan.listen('127.0.0.1', 0);
    try {
      for (const as of [grace, LOCAL_USER_ID]) {
        const answer = await fetch(`http://127.0.0.1:${String(port)}/v1/auth/session`, { headers: forged(as) });
        // A peer on this machine with no sign-in is the first person: never the forged one, never a hub viewer.
        expect(answer.status).toBe(200);
        expect(((await answer.json()) as { user: { id: string } }).user.id).toBe(LOCAL_USER_ID);
      }
    } finally {
      await lan.close();
    }
  });

  it('forged headers straight at the engine name nobody: without the mark, or with a wrong one', async () => {
    const viewer = forwardedHubViewer({ linkId: 'link', subject: 'hub-stranger', name: 'S', email: null }) as Record<
      string,
      string
    >;
    const unmarked = Object.fromEntries(Object.entries(viewer).filter(([name]) => name !== 'x-cuck-forwarded-by'));
    for (const headers of [
      { ...forged(grace), authorization: `Bearer ${TOKEN}` },
      { ...unmarked, authorization: `Bearer ${TOKEN}` },
      { ...unmarked, 'x-cuck-forwarded-by': 'f'.repeat(64), authorization: `Bearer ${TOKEN}` },
    ]) {
      const answer = await t.request('GET', '/v1/auth/session', { headers });
      expect(answer.statusCode).toBe(200);
      expect(answer.json<{ user: { id: string } }>().user.id).toBe(LOCAL_USER_ID);
    }
  });

  it('mutant: every viewer mapped to the admin (allowAll) — caught', async () => {
    pageIdentitySeams.find = (_db, linkId, subject) =>
      Promise.resolve({
        linkId,
        subject,
        userId: LOCAL_USER_ID,
        origin: 'linked',
        linkedAt: new Date(),
        disabled: false,
      });
    const problems = await welcomeOnly('hub-stranger');
    expect(problems.length).toBeGreaterThanOrEqual(5);
    expect(problems[0]).toMatch(/^\/v1\/auth\/session: 200/);
  });

  it('mutant: a lookup that ignores the link — caught', async () => {
    pageIdentitySeams.find = (db, _linkId, subject) => findHubPerson(db, 'other', subject);
    const problems = await welcomeOnly('hub-ada');
    expect(problems.length).toBeGreaterThanOrEqual(5);
  });
});

describe('the hub viewer header (core/http/client-ip.ts)', () => {
  const viewers = fc.record({
    linkId: fc.string({ minLength: 1, maxLength: 64 }),
    subject: fc.string({ minLength: 1, maxLength: 200 }),
    name: fc.string({ maxLength: 200, unit: 'binary' }),
    email: fc.oneof(fc.constant(null), fc.string({ maxLength: 254 })),
  });

  it('property: what the door names is what the engine reads, only with the mark', () => {
    fc.assert(
      fc.property(viewers, (viewer) => {
        const headers = forwardedHubViewer(viewer);
        expect(forwardedHubViewerOf(headers)).toEqual(viewer);
        const unmarked = { ...headers, 'x-cuck-forwarded-by': 'f'.repeat(64) };
        expect(forwardedHubViewerOf(unmarked)).toBeNull();
        // Never a person: the viewer header names nobody of this app.
        expect(forwardedPersonOf(headers)).toBeNull();
      }),
      { numRuns: 300 },
    );
  });

  it('property: any value under the mark never throws, and only a whole viewer comes out', () => {
    const mark = forwardedFor('::1')['x-cuck-forwarded-by'] as string;
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ maxLength: 3000 }),
          fc.jsonValue().map((value) => JSON.stringify(value)),
        ),
        (raw) => {
          for (const value of [raw, Buffer.from(raw).toString('base64url')]) {
            const read = forwardedHubViewerOf({ 'x-cuck-hub-viewer': value, 'x-cuck-forwarded-by': mark });
            if (read !== null) {
              expect(typeof read.linkId === 'string' && read.linkId !== '').toBe(true);
              expect(typeof read.subject === 'string' && read.subject !== '').toBe(true);
              expect(typeof read.name).toBe('string');
              expect(read.email === null || typeof read.email === 'string').toBe(true);
            }
          }
        },
      ),
      { numRuns: 500 },
    );
  });
});

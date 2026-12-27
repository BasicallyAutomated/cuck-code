/**
 * The egress proxy over a real Unix socket, with a stand-in upstream on loopback: the test's resolver answers
 * documentation-free public addresses and `connectTo` lands them on the stand-in, so the checks the real proxy
 * makes (decision, addresses, canaries, the log) all run unchanged. The real-engine proof is scripts/verify/egress.ts.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request, type Server } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { EgressLogEntry } from './log.ts';
import { parsePolicy } from './policy.ts';
import { EgressProxy, type ProxyDeps } from './proxy.ts';

const PUBLIC = '93.184.215.14';
const CANARY = 'cc-canary-feedfacecafebeef00';
const ADDRESSES: Readonly<Record<string, readonly string[]>> = {
  'registry.npmjs.org': [PUBLIC],
  'files.pythonhosted.org': [PUBLIC],
  'rebind.example.com': [PUBLIC, ['10', '1', '2', '3'].join('.')],
  'private.example.com': [['192', '168', '7', '7'].join('.')],
  'assets.example.org': [PUBLIC],
};

class TestProxy extends EgressProxy {
  upstreamPort = 0;
  override connectTo(address: string, port: number): Socket {
    // The checked public address lands on the stand-in; a named route's own target is used as it is.
    return address === PUBLIC ? super.connectTo('127.0.0.1', this.upstreamPort) : super.connectTo(address, port);
  }
}

let dir: string;
let upstream: Server;
let proxy: TestProxy;
let socketPath: string;
const log: EgressLogEntry[] = [];
const canaries: string[] = [];
const seen: { host: string | undefined; body: string }[] = [];

const policy = parsePolicy({
  allow: ['registry.npmjs.org', 'files.pythonhosted.org', 'rebind.example.com', 'private.example.com'],
  assets: ['assets.example.org'],
  block: ['files.pythonhosted.org'],
  routes: ['hub'],
  canaries: [CANARY],
});

/** Raw bytes to the proxy socket; resolves with everything it answered once it closes or goes quiet. */
function raw(text: string, waitMs = 400): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect(socketPath);
    const chunks: Buffer[] = [];
    let timer = setTimeout(done, waitMs);
    function done() {
      socket.destroy();
      resolve(Buffer.concat(chunks).toString('utf8'));
    }
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      clearTimeout(timer);
      timer = setTimeout(done, waitMs);
    });
    socket.on('close', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    socket.on('error', () => undefined);
    socket.write(text);
  });
}

/** A plain-HTTP request through the proxy (absolute form). */
function viaProxy(
  url: string,
  headers: Record<string, string> = {},
  body = '',
  method = body === '' ? 'GET' : 'POST',
): Promise<{ status: number; refused: string | undefined; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, method, path: url, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const refused = res.headers['x-egress-refused'];
        resolve({
          status: res.statusCode ?? 0,
          refused: typeof refused === 'string' ? refused : undefined,
          text: Buffer.concat(chunks).toString(),
        });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 150));

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'cce-'));
  socketPath = path.join(dir, 'p.sock');
  upstream = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      seen.push({ host: req.headers.host, body: Buffer.concat(chunks).toString() });
      res.end('upstream-says-hi');
    });
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const port = (upstream.address() as AddressInfo).port;
  const deps: ProxyDeps = {
    settings: { denyHosts: ['hub.example.org'], routes: { hub: { host: '127.0.0.1', port } } },
    record: (entry) => log.push(entry),
    onCanary: (_context, where) => canaries.push(where),
    resolve: (host) => {
      const found = ADDRESSES[host];
      return found === undefined ? Promise.reject(new Error('ENOTFOUND')) : Promise.resolve(found);
    },
  };
  proxy = new TestProxy(deps);
  proxy.upstreamPort = port;
  await proxy.open('p1', socketPath, { sandboxId: 's1', projectId: 'p1' }, policy);
});

afterAll(async () => {
  await proxy.closeAll();
  await new Promise((resolve) => upstream.close(resolve));
  await rm(dir, { recursive: true, force: true });
});

beforeEach(() => {
  log.length = 0;
  canaries.length = 0;
  seen.length = 0;
  proxy.setPolicy('p1', policy);
});

describe('the egress proxy', () => {
  it('opens a tunnel to an allowed host, pipes bytes and logs it once with byte counts', async () => {
    const answer = await raw(
      'CONNECT registry.npmjs.org:443 HTTP/1.1\r\nHost: registry.npmjs.org:443\r\n\r\n' +
        'GET /left-pad HTTP/1.1\r\nHost: registry.npmjs.org\r\nConnection: close\r\n\r\n',
    );
    expect(answer).toContain('200 Connection Established');
    expect(answer).toContain('upstream-says-hi');
    await settled();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      method: 'CONNECT',
      host: 'registry.npmjs.org',
      port: 443,
      decision: 'allowed',
      reason: 'allowed',
      status: 200,
      projectId: 'p1',
      sandboxId: 's1',
    });
    expect(log[0]?.bytesUp).toBeGreaterThan(40);
    expect(log[0]?.bytesDown).toBeGreaterThan(10);
  });

  it('refuses blocked, unlisted, private, rebinding and hub hosts with a readable 403, each logged', async () => {
    const cases: [string, string][] = [
      ['files.pythonhosted.org:443', 'blocked'],
      ['example.net:443', 'not_allowed'],
      ['private.example.com:443', 'private_address'],
      ['rebind.example.com:443', 'private_address'],
      ['hub.example.org:443', 'hub'],
      [`${['10', '0', '0', '1'].join('.')}:443`, 'ip_literal'],
      ['db.routes.internal:5432', 'route_not_allowed'],
    ];
    for (const [target, reason] of cases) {
      const answer = await raw(`CONNECT ${target} HTTP/1.1\r\n\r\n`);
      expect(answer, target).toContain('403 Forbidden');
      expect(answer, target).toContain(`X-Egress-Refused: ${reason}`);
    }
    await settled();
    expect(log.map((entry) => entry.reason)).toEqual(cases.map(([, reason]) => reason));
    expect(log.every((entry) => entry.decision === 'refused' && entry.bytesUp === 0)).toBe(true);
    expect(seen).toHaveLength(0);
  });

  it('a named route reaches its private target only through its name', async () => {
    const answer = await raw(
      'CONNECT hub.routes.internal:1 HTTP/1.1\r\n\r\nGET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n',
    );
    expect(answer).toContain('upstream-says-hi');
    await settled();
    expect(log[0]).toMatchObject({ route: 'hub', decision: 'allowed' });
  });

  it('forwards plain HTTP with the original Host and strips Proxy-* headers', async () => {
    const answer = await viaProxy('http://registry.npmjs.org/left-pad?x=1', { 'proxy-authorization': 'Basic abc' });
    expect(answer).toMatchObject({ status: 200, text: 'upstream-says-hi' });
    expect(seen[0]?.host).toBe('registry.npmjs.org');
    await settled();
    expect(log[0]).toMatchObject({
      method: 'GET',
      host: 'registry.npmjs.org',
      port: 80,
      status: 200,
      decision: 'allowed',
    });
    const refused = await viaProxy('http://example.net/');
    expect(refused).toMatchObject({ status: 403, refused: 'not_allowed' });
  });

  it('a canary in a header refuses the request and closes the sandbox until a new policy', async () => {
    // The proxy cuts the connection: the request fails rather than answering.
    const answer = await viaProxy('http://registry.npmjs.org/', { authorization: `Bearer ${CANARY}` }).catch(
      () => null,
    );
    expect(answer?.status).not.toBe(200);
    expect(canaries).toEqual(['headers']);
    expect(seen).toHaveLength(0);
    const after = await raw('CONNECT registry.npmjs.org:443 HTTP/1.1\r\n\r\n');
    expect(after).toContain('X-Egress-Refused: canary_closed');
    proxy.setPolicy('p1', policy);
    expect(await raw('CONNECT registry.npmjs.org:443 HTTP/1.1\r\n\r\n', 200)).toContain('200 Connection Established');
    await settled();
    expect(log.map((entry) => entry.reason).slice(0, 2)).toEqual(['canary', 'canary_closed']);
    expect(log[0]?.canary).toBe('headers');
  });

  it('a canary inside a tunnel or a plain-HTTP body is caught before it reaches the upstream', async () => {
    await raw(`CONNECT registry.npmjs.org:443 HTTP/1.1\r\n\r\nPOST / HTTP/1.1\r\nHost: x\r\n\r\nkey=${CANARY}`);
    proxy.setPolicy('p1', policy);
    await viaProxy('http://registry.npmjs.org/upload', {}, `secret=${CANARY}`).catch(() => undefined);
    await settled();
    expect(canaries).toEqual(['tunnel', 'body']);
    expect(seen.some((entry) => entry.body.includes(CANARY))).toBe(false);
  });

  it('a page-asset host takes a plain GET and HEAD; a POST, a PUT and a tunnel to it are refused (get_only), each logged', async () => {
    expect(await viaProxy('http://assets.example.org/lib.js')).toMatchObject({ status: 200, text: 'upstream-says-hi' });
    expect((await viaProxy('http://assets.example.org/lib.js', {}, '', 'HEAD')).status).toBe(200);
    expect(await viaProxy('http://assets.example.org/upload', {}, 'x=1')).toMatchObject({
      status: 403,
      refused: 'get_only',
    });
    expect(await viaProxy('http://assets.example.org/upload', {}, 'x=1', 'PUT')).toMatchObject({ refused: 'get_only' });
    // An absolute https:// request is decided the same way before the proxy opens any TLS.
    expect(await viaProxy('https://assets.example.org/upload', {}, 'x=1')).toMatchObject({ refused: 'get_only' });
    expect(await raw('CONNECT assets.example.org:443 HTTP/1.1\r\n\r\n')).toContain('X-Egress-Refused: get_only');
    await settled();
    expect(log.map((entry) => `${entry.method} ${entry.reason}`)).toEqual([
      'GET allowed',
      'HEAD allowed',
      'POST get_only',
      'PUT get_only',
      'POST get_only',
      'CONNECT get_only',
    ]);
    expect(seen.map((entry) => entry.body)).toEqual(['', '']);
  });

  it('the allow list opens an asset host fully, and a block wins over it', async () => {
    proxy.setPolicy('p1', parsePolicy({ allow: ['assets.example.org'], assets: ['assets.example.org'] }));
    expect(await viaProxy('http://assets.example.org/upload', {}, 'x=1')).toMatchObject({ status: 200 });
    proxy.setPolicy('p1', parsePolicy({ assets: ['assets.example.org'], block: ['assets.example.org'] }));
    expect(await viaProxy('http://assets.example.org/lib.js')).toMatchObject({ refused: 'blocked' });
  });

  it('without a policy nothing leaves, and that is logged too', async () => {
    proxy.setPolicy('p1', null);
    expect(await raw('CONNECT registry.npmjs.org:443 HTTP/1.1\r\n\r\n')).toContain('X-Egress-Refused: no_policy');
    await settled();
    expect(log).toHaveLength(1);
  });
});

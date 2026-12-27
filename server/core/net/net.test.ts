/**
 * The SSRF defences (./addresses.ts, ./safe-fetch.ts): which addresses count as public, what a URL may be, and what
 * the client does on the wire (no redirects, DNS pinned to the checked address, size and time caps).
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isPublicAddress } from './addresses.ts';
import { SafeFetchError, checkPublicUrl, safeFetch } from './safe-fetch.ts';

describe('isPublicAddress', () => {
  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '172.32.0.1',
    '100.63.255.255',
    '2606:4700:4700::1111',
    '[2606:4700:4700::1111]',
    '::ffff:8.8.8.8',
    '64:ff9b::808:808',
  ])('%s is public', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    ['192', '168', '0', '1'].join('.'),
    '192.0.2.1',
    '198.18.0.1',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    '64:ff9b::a00:1',
    '2002:7f00:1::',
    'fe80::1',
    'fd00::1',
    'fc00::1',
    'fec0::1',
    'ff02::1',
    '2001:db8::1',
    'not an address',
    '',
  ])('%s is not', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe('checkPublicUrl', () => {
  it('accepts an https URL on a public name or address', () => {
    expect(checkPublicUrl('https://hooks.example.com/a?b=1').href).toBe('https://hooks.example.com/a?b=1');
    expect(checkPublicUrl('https://8.8.8.8/x').hostname).toBe('8.8.8.8');
  });

  it.each([
    ['http://hooks.example.com/', 'invalid_url'],
    ['https://user:pw@hooks.example.com/', 'invalid_url'],
    ['ftp://hooks.example.com/', 'invalid_url'],
    ['nonsense', 'invalid_url'],
    ['https://localhost/', 'blocked'],
    ['https://app.localhost/', 'blocked'],
    ['https://host.internal/', 'blocked'],
    ['https://printer.local/', 'blocked'],
    ['https://intranet/', 'blocked'],
    ['https://127.0.0.1/', 'blocked'],
    ['https://0x7f.1/', 'blocked'],
    ['https://2130706433/', 'blocked'],
    ['https://[::1]/', 'blocked'],
    ['https://169.254.169.254/latest/meta-data', 'blocked'],
  ])('refuses %s (%s)', (url, code) => {
    expect(() => checkPublicUrl(url)).toThrow(expect.objectContaining({ code }) as Error);
  });

  it('lets a test or a developer allow http and private hosts, explicitly', () => {
    expect(checkPublicUrl('http://127.0.0.1:8080/', { allowHttp: true, allowPrivate: true }).port).toBe('8080');
  });
});

describe('safeFetch', () => {
  let server: Server;
  let base: string;
  const big = 'x'.repeat(200_000);
  const local = { allowHttp: true, allowPrivate: true } as const;

  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.url === '/redirect') {
        response.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' });
        response.end();
        return;
      }
      if (request.url === '/slow') return;
      if (request.url === '/big') {
        response.end(big);
        return;
      }
      let body = '';
      request.on('data', (chunk: Buffer) => {
        body += chunk.toString();
      });
      request.on('end', () => {
        response.writeHead(201, { 'x-seen': String(request.headers['webhook-id'] ?? '') });
        response.end(JSON.stringify({ method: request.method, body }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it('posts a body with the given headers and answers the status, headers and text', async () => {
    const result = await safeFetch(`${base}/echo`, { ...local, body: '{"a":1}', headers: { 'webhook-id': 'evt_1' } });
    expect(result.status).toBe(201);
    expect(JSON.parse(result.body)).toEqual({ method: 'POST', body: '{"a":1}' });
    expect(result.headers).toContainEqual({ name: 'x-seen', value: 'evt_1' });
    expect(result.truncated).toBe(false);
  });

  it('does not follow redirects: the 302 is the answer', async () => {
    const result = await safeFetch(`${base}/redirect`, local);
    expect(result.status).toBe(302);
    expect(result.headers).toContainEqual({ name: 'location', value: 'http://169.254.169.254/latest/meta-data' });
  });

  it('stops reading a big answer and says so', async () => {
    const result = await safeFetch(`${base}/big`, { ...local, maxResponseBytes: 1000 });
    expect(result.body).toHaveLength(1000);
    expect(result.truncated).toBe(true);
  });

  it('refuses a request body over its limit before sending anything', async () => {
    await expect(
      safeFetch(`${base}/echo`, { ...local, body: 'x'.repeat(100), maxRequestBytes: 10 }),
    ).rejects.toMatchObject({
      code: 'too_large',
    });
  });

  it('gives up on a receiver that never answers', async () => {
    await expect(safeFetch(`${base}/slow`, { ...local, timeoutMs: 200 })).rejects.toMatchObject({ code: 'timeout' });
  });

  it('refuses a private destination unless allowed, by address and by name', async () => {
    await expect(safeFetch(`${base}/echo`, { allowHttp: true })).rejects.toMatchObject({ code: 'blocked' });
    await expect(
      safeFetch(`http://pretty.example.com:${new URL(base).port}/echo`, {
        allowHttp: true,
        resolve: () => Promise.resolve([{ address: '10.0.0.7', family: 4 }]),
      }),
    ).rejects.toMatchObject({ code: 'blocked' });
  });

  it('checks every address a name has, and connects to the one it checked (no DNS rebinding)', async () => {
    let lookups = 0;
    // The name answers a public address first and a private one second: refused, never connected.
    await expect(
      safeFetch(`http://mixed.example.com:${new URL(base).port}/echo`, {
        allowHttp: true,
        resolve: () => {
          lookups += 1;
          return Promise.resolve([
            { address: '8.8.8.8', family: 4 },
            { address: '127.0.0.1', family: 4 },
          ]);
        },
      }),
    ).rejects.toBeInstanceOf(SafeFetchError);
    expect(lookups).toBe(1);
    // Allowed to be local: the connection goes to the resolved address, not to a second lookup of the name.
    lookups = 0;
    const result = await safeFetch(`http://pinned.example.com:${new URL(base).port}/echo`, {
      ...local,
      resolve: () => {
        lookups += 1;
        return Promise.resolve([{ address: '127.0.0.1', family: 4 }]);
      },
    });
    expect(result.status).toBe(201);
    expect(lookups).toBe(1);
  });

  it('classifies a name that does not exist', async () => {
    await expect(safeFetch('https://no-such-host.invalid/', { timeoutMs: 5_000 })).rejects.toMatchObject({
      code: 'dns',
    });
  });
});

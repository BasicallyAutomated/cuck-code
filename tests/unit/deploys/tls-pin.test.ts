/**
 * Certificate pinning (deploy-runner/src/tls-pin.ts) against real HTTPS servers with self-signed certificates made by
 * openssl: the pinned certificate is accepted, any other is refused BEFORE the request reaches the server, both pin
 * forms read, and the health gate and the HMAC client go through it. The control: the same server reached without
 * the pin is refused by the system's authorities, so a pin is the only way in, never "accept anything".
 */
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signResponse, verifyRequest, NonceCache } from '../../../deploy-runner/src/channel.ts';
import { RunnerClient, RunnerUnreachable } from '../../../deploy-runner/src/client.ts';
import { parseTarget } from '../../../deploy-runner/src/config.ts';
import { checkHealth, fetchGet } from '../../../deploy-runner/src/health.ts';
import { parseTlsPin, pinnedRequest, PinMismatch, pinOf } from '../../../deploy-runner/src/tls-pin.ts';

interface Cert {
  readonly key: string;
  readonly cert: string;
  readonly pin: string;
  readonly hexPin: string;
}

function makeCert(dir: string, name: string): Cert {
  const key = join(dir, `${name}.key`);
  const cert = join(dir, `${name}.crt`);
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-keyout',
      key,
      '-out',
      cert,
      '-days',
      '2',
      '-subj',
      `/CN=${name}`,
    ],
    { stdio: 'ignore' },
  );
  const pem = readFileSync(cert, 'utf8');
  const x509 = new X509Certificate(pem);
  return { key: readFileSync(key, 'utf8'), cert: pem, pin: pinOf(x509.raw), hexPin: `sha256:${x509.fingerprint256}` };
}

const SECRET = 'a-test-secret-of-enough-length';
let a: Cert;
let b: Cert;
let server: Server;
let base = '';
const seen: string[] = [];

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ccsu-tls-'));
  a = makeCert(dir, 'a');
  b = makeCert(dir, 'b');
  const nonces = new NonceCache();
  server = createServer({ key: a.key, cert: a.cert }, (request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (c: Buffer) => chunks.push(c));
    request.on('end', () => {
      seen.push(`${request.method ?? ''} ${request.url ?? ''}`);
      if (request.url === '/__lan/build') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('{"build":"cc-0123456789ab"}');
        return;
      }
      if (request.url === '/signed') {
        const body = Buffer.concat(chunks).toString('utf8');
        const verdict = verifyRequest(request.headers, new Map([['hub', SECRET]]), 'POST', '/signed', body, nonces);
        const text = JSON.stringify({ ok: verdict.ok });
        response.writeHead(200, {
          'x-cc-mac': verdict.ok ? signResponse('hub', SECRET, verdict.nonce, 200, text) : '',
        });
        response.end(text);
        return;
      }
      response.writeHead(200);
      response.end('<form id="sign-in">');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `https://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('certificate pinning', () => {
  it('reads both pin forms and nothing else', () => {
    expect(parseTlsPin(a.pin)?.length).toBe(32);
    expect(parseTlsPin(a.hexPin)?.equals(parseTlsPin(a.pin) ?? Buffer.alloc(0))).toBe(true);
    expect(parseTlsPin('sha256/short=')).toBeNull();
    expect(parseTlsPin('md5:00')).toBeNull();
  });

  it('accepts the pinned certificate, in either form', async () => {
    expect((await pinnedRequest(`${base}/login`, { method: 'GET' }, a.pin)).body).toContain('sign-in');
    expect((await pinnedRequest(`${base}/login`, { method: 'GET' }, a.hexPin)).status).toBe(200);
  });

  it('refuses any other certificate before the request is written', async () => {
    const before = seen.length;
    await expect(pinnedRequest(`${base}/login?secret=1`, { method: 'GET' }, b.pin)).rejects.toBeInstanceOf(PinMismatch);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(seen.slice(before)).toEqual([]);
  });

  it('control: without a pin the self-signed certificate is refused by the authorities', async () => {
    await expect(fetchGet(`${base}/login`, { method: 'GET' })).rejects.toThrow();
    expect((await fetchGet(`${base}/login`, { method: 'GET', tlsPin: a.pin })).status).toBe(200);
  });

  it('the health gate passes only with the right pin', async () => {
    const checks = (pin: string) =>
      parseTarget(
        {
          id: 'cuckcode',
          name: 'This app',
          images: ['cuckcode-serve'],
          compose: { project: 'p', files: ['/x/compose.yml'], cwd: '/x' },
          health: {
            checks: [
              { kind: 'version', url: `${base}/__lan/build`, field: 'build', tlsPin: pin },
              { kind: 'page', url: `${base}/__lan/login`, contains: 'sign-in', tlsPin: pin },
              { kind: 'read', url: `${base}/__lan/ready`, contains: 'sign-in', tlsPin: pin },
            ],
          },
        },
        'target',
      ).health.checks;
    const good = await checkHealth(checks(a.pin), 'cc-0123456789ab');
    expect(good.ok).toBe(true);
    const wrong = await checkHealth(checks(b.pin), 'cc-0123456789ab');
    expect(wrong.ok).toBe(false);
    expect(wrong.results.every((r) => r.detail.includes('not the pinned one'))).toBe(true);
  });

  it('a pin only on https, and only a real pin', () => {
    const at = (check: Record<string, unknown>) => () =>
      parseTarget(
        {
          id: 'app',
          name: 'App',
          images: ['app'],
          compose: { project: 'p', files: ['/x/c.yml'], cwd: '/x' },
          health: {
            checks: [
              check,
              { kind: 'page', url: 'http://x/l', contains: 'x' },
              { kind: 'read', url: 'http://x/r', contains: 'x' },
            ],
          },
        },
        't',
      );
    expect(at({ kind: 'version', url: 'http://x/v', field: 'v', tlsPin: a.pin })).toThrow(/only on an https URL/);
    expect(at({ kind: 'version', url: 'https://x/v', field: 'v', tlsPin: 'sha256/nope' })).toThrow(/tlsPin/);
    expect(at({ kind: 'version', url: 'https://x/v', field: 'v', tlsPin: a.pin })).not.toThrow();
  });

  it('the HMAC client (the audit copy) goes through the pin too', async () => {
    const pinned = new RunnerClient({ baseUrl: base, clientId: 'hub', secret: SECRET, tlsPin: a.pin });
    expect(await pinned.call('POST', '/signed', { rows: [] })).toEqual({ ok: true });
    const impostor = new RunnerClient({ baseUrl: base, clientId: 'hub', secret: SECRET, tlsPin: b.pin });
    await expect(impostor.call('POST', '/signed', { rows: [] })).rejects.toBeInstanceOf(RunnerUnreachable);
  });
});

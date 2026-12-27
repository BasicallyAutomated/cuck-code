/**
 * The LAN page's TLS pieces (server/core/lan/tls.ts, L.17), alone: what plain HTTP is answered, the person's own
 * certificate (read, checked against its key), and one port that speaks HTTPS and redirects plain HTTP.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { pinnedFetch } from '../../../packages/cli/src/worker/pin.ts';
import { createTlsListener, ownCertificate, plainAnswer } from '../../core/lan/tls.ts';
import { makeGatewayCertificate } from '../machines/certificate.ts';

const dir = mkdtempSync(join(tmpdir(), 'lan-tls-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('plain HTTP on a TLS port', () => {
  it('redirects a GET or HEAD and refuses everything else, the sign-in always', () => {
    expect(plainAnswer('GET', '/projects/x?y=1')).toBe('redirect');
    expect(plainAnswer('HEAD', '/')).toBe('redirect');
    expect(plainAnswer('POST', '/v1/auth/session')).toBe('refuse');
    expect(plainAnswer('POST', '/__lan/login')).toBe('refuse');
    // However the sign-in is spelled, a GET to it is not a way to have it redirected either.
    expect(plainAnswer('GET', '//__lan/./login?x')).toBe('refuse');
    expect(plainAnswer('GET', '/%E0%A4%A')).toBe('refuse');
  });
});

describe('the person’s own certificate', () => {
  const one = makeGatewayCertificate('Own', new Date());
  const other = makeGatewayCertificate('Other', new Date());
  const write = (name: string, text: string) => {
    const file = join(dir, name);
    writeFileSync(file, text);
    return file;
  };

  it('is read with its fingerprint when the key belongs to it', () => {
    const identity = ownCertificate(write('c.pem', one.certificate), write('k.pem', one.privateKey));
    expect(identity).toMatchObject({ source: 'own', fingerprint: one.fingerprint });
  });

  it('is refused when the key is another certificate’s, unreadable or not PEM', () => {
    expect(() => ownCertificate(write('c2.pem', one.certificate), write('k2.pem', other.privateKey))).toThrow(
      /does not belong/,
    );
    expect(() => ownCertificate(join(dir, 'missing.pem'), write('k3.pem', one.privateKey))).toThrow(/read/);
    expect(() => ownCertificate(write('c4.pem', 'not a certificate'), write('k4.pem', one.privateKey))).toThrow(
      /not a PEM/,
    );
  });
});

describe('one port, HTTPS and a redirect', () => {
  it('serves TLS with the certificate and redirects plain HTTP to the bound address', async () => {
    const identity = makeGatewayCertificate('Port', new Date());
    const secure = createHttpsServer({ cert: identity.certificate, key: identity.privateKey }, (_req, res) => {
      res.end('secure');
    });
    const listener = createTlsListener(secure);
    const port = await listener.listen('127.0.0.1', 0);
    try {
      const answer = await pinnedFetch(identity.fingerprint)(`https://127.0.0.1:${String(port)}/x`);
      expect(await answer.text()).toBe('secure');
      const location = await new Promise<string | undefined>((resolve, reject) => {
        httpRequest({ host: '127.0.0.1', port, path: '/a/b?c=d', headers: { host: 'elsewhere.example' } }, (res) => {
          res.resume();
          resolve(res.statusCode === 308 ? res.headers.location : `status ${String(res.statusCode)}`);
        })
          .once('error', reject)
          .end();
      });
      expect(location).toBe(`https://127.0.0.1:${String(port)}/a/b?c=d`);
    } finally {
      await listener.close();
    }
  });
});

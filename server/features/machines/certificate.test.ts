/**
 * The worker gateway's certificate (L.18) and its store: the hand-made DER parses as a v3 self-signed ECDSA P-256
 * certificate whose key is the one answered and whose fingerprint is the DER's SHA-256; the store keeps ONE
 * certificate across relaunches with its key sealed (the file never holds the key in the clear), makes a new one
 * when the key no longer opens (another app secret), and remembers Accept workers (on by default).
 */
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fingerprintOfPem, makeGatewayCertificate, oid } from './certificate.ts';
import { gatewayStateStore } from './gateway-state.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'worker-gateway-cert-'));
  dirs.push(dir);
  return dir;
};

describe('the worker gateway certificate', () => {
  it('encodes object identifiers as DER does', () => {
    expect(oid('1.2.840.10045.4.3.2').toString('hex')).toBe('06082a8648ce3d040302');
    expect(oid('2.5.29.19').toString('hex')).toBe('0603551d13');
  });

  it('is a self-signed ECDSA P-256 certificate of its own key, valid now', () => {
    const now = new Date('2026-11-18T00:00:00Z');
    const made = makeGatewayCertificate('Acme Code', now);
    const cert = new X509Certificate(made.certificate);
    expect(cert.subject).toBe('CN=Acme Code');
    expect(cert.issuer).toBe('CN=Acme Code');
    expect(cert.ca).toBe(false);
    expect(cert.publicKey.asymmetricKeyDetails).toMatchObject({ namedCurve: 'prime256v1' });
    expect(cert.checkPrivateKey(createPrivateKey(made.privateKey))).toBe(true);
    expect(cert.verify(cert.publicKey)).toBe(true);
    expect(new Date(cert.validFrom).getTime()).toBeLessThan(now.getTime());
    expect(new Date(cert.validTo).getUTCFullYear()).toBe(9999);
    expect(made.fingerprint).toBe(cert.fingerprint256);
    expect(fingerprintOfPem(made.certificate)).toBe(cert.fingerprint256);
    // Two certificates never share a fingerprint (a random serial and key each).
    expect(makeGatewayCertificate('Acme Code', now).fingerprint).not.toBe(made.fingerprint);
  });
});

describe('the worker gateway state', () => {
  it('keeps one certificate across relaunches, its key sealed, and Accept workers (on by default)', () => {
    const file = join(scratch(), 'worker-gateway.json');
    const first = gatewayStateStore(file, 'app-secret-one');
    expect(first.acceptWorkers()).toBe(true);
    const made = first.certificate('Acme Code', new Date());
    first.setAcceptWorkers(false);
    const raw = readFileSync(file, 'utf8');
    expect(raw).not.toContain('PRIVATE KEY');
    expect(raw).not.toContain(made.privateKey.split('\n')[1] ?? 'x');

    const again = gatewayStateStore(file, 'app-secret-one');
    expect(again.acceptWorkers()).toBe(false);
    const reopened = again.certificate('Acme Code', new Date());
    expect(reopened.fingerprint).toBe(made.fingerprint);
    expect(reopened.privateKey).toBe(made.privateKey);
  });

  it('makes a new certificate when the key no longer opens (another app secret)', () => {
    const file = join(scratch(), 'worker-gateway.json');
    const made = gatewayStateStore(file, 'app-secret-one').certificate('Acme Code', new Date());
    const other = gatewayStateStore(file, 'app-secret-two').certificate('Acme Code', new Date());
    expect(other.fingerprint).not.toBe(made.fingerprint);
  });
});

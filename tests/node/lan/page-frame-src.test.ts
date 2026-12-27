/**
 * The LAN page frames its own previews (2026-11-29: the editor's Preview tab showed Chrome's "This content is blocked"):
 * the page's policy (config/csp.ts) named no frame source at all (`frame-src 'none'`), and the tab frames `/pf/…` on
 * the page's origin, which the gateway only redirects to the preview origin. A CSP checks every hop, so the page's
 * `frame-src` now names both: `'self'` for the hop, the preview origin for the page that runs there.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cspHeaderValue, previewFrameSrc, webSecurityHeaders } from '../../../config/csp.ts';
import { createGateway } from '../../../server/core/lan/gateway.ts';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

function get(url: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined> }>((resolve, reject) => {
    const req = httpRequest(url, { headers }, (res) => {
      res.resume();
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, headers: res.headers });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function page(previewOrigin: () => string | null) {
  const root = mkdtempSync(join(tmpdir(), 'lan-frame-src-'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><html><head><title>App</title></head><body></body></html>');
  const gateway = createGateway({
    engineUrl: 'http://127.0.0.1:9',
    engineToken: 'token',
    webRoot: root,
    passwordHash: () => null,
    appName: 'Acme Code',
    previewOrigin,
    pageHeaders: (origin) => webSecurityHeaders({ previewOrigin: origin }),
  });
  const port = await gateway.listen('127.0.0.1', 0);
  cleanups.push(async () => {
    await gateway.close();
    rmSync(root, { recursive: true, force: true });
  });
  return `http://127.0.0.1:${String(port)}`;
}

const frameSrc = (csp: unknown): string | undefined =>
  String(csp)
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('frame-src '));

describe('the LAN page’s frame-src', () => {
  it('names the page’s own origin (the redirect hop) and the preview origin', async () => {
    const base = await page(() => 'https://10.20.12.6:47801');
    const answer = await get(`${base}/`);
    expect(answer.status).toBe(200);
    expect(frameSrc(answer.headers['content-security-policy'])).toBe("frame-src 'self' https://10.20.12.6:47801");
    // The page itself is still framed by nobody.
    expect(String(answer.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
  });

  it('negative control: with no preview origin the page frames nothing, as the static web build does', async () => {
    const base = await page(() => null);
    const answer = await get(`${base}/`);
    expect(frameSrc(answer.headers['content-security-policy'])).toBe("frame-src 'none'");
    expect(frameSrc(cspHeaderValue('web'))).toBe("frame-src 'none'");
  });

  it('a new preview origin is a new ETag: a cached page never keeps the old policy through a 304', async () => {
    let origin = 'https://10.20.12.6:47801';
    const base = await page(() => origin);
    const first = await get(`${base}/`);
    const etag = String(first.headers['etag']);
    expect((await get(`${base}/`, { 'if-none-match': etag })).status).toBe(304);
    origin = 'https://10.20.12.7:47801';
    const after = await get(`${base}/`, { 'if-none-match': etag });
    expect(after.status).toBe(200);
    expect(frameSrc(after.headers['content-security-policy'])).toBe("frame-src 'self' https://10.20.12.7:47801");
  });

  it('the tab’s /pf/ path on the page’s origin is only a redirect to the preview origin', async () => {
    const base = await page(() => 'https://10.20.12.6:47801');
    const answer = await get(`${base}/pf/p-1/c/cap/index.html`);
    expect(answer.status).toBe(307);
    expect(answer.headers['location']).toBe('https://10.20.12.6:47801/pf/p-1/c/cap/index.html');
  });

  it('only an origin is ever written into the policy', () => {
    expect(previewFrameSrc("'none'", 'http://127.0.0.1:47801')).toBe("'self' http://127.0.0.1:47801");
    expect(previewFrameSrc('https://apps.example', 'http://[::1]:47801')).toBe(
      "https://apps.example 'self' http://[::1]:47801",
    );
    for (const bad of [
      "https://x.example; script-src 'unsafe-inline'",
      'https://x.example/path',
      '*',
      "'self'",
      'data:',
    ]) {
      expect(previewFrameSrc("'none'", bad), bad).toBe("'none'");
    }
    expect(previewFrameSrc("'none'", null)).toBe("'none'");
  });
});

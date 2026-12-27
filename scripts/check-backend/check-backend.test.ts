/**
 * The conformance kit proves itself both ways: the mock backend served over HTTP (scripts/mock-server) passes every
 * check, reads and writes; a server that breaks the contract (a body missing a field, an error without the
 * envelope) fails exactly the checks it should, with the fix hint.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startMockServer, type MockServer } from '../mock-server/server.ts';
import { formatReport } from './report.ts';
import { runConformance } from './run.ts';

let mock: MockServer;
beforeAll(async () => {
  // Like the engine: every request needs the launch token (no sign-in, nothing to refresh).
  mock = await startMockServer({ latencyScale: 0.02, tokensPerSecond: 8, requireAuth: true });
});
afterAll(async () => {
  await mock.close();
});

describe('check:backend against the mock server', () => {
  it('passes everything, with writes, and exercises most of the contract', async () => {
    const report = await runConformance({ baseUrl: mock.url, writes: true, token: mock.token });
    const failures = report.results.filter((result) => result.status === 'fail');
    expect(failures, formatReport(report)).toEqual([]);
    expect(report.ok).toBe(true);
    for (const group of ['connect', 'auth', 'contract', 'errors', 'pagination', 'streams', 'uploads', 'realtime']) {
      expect(
        report.results.some((result) => result.group === group && result.status === 'pass'),
        group,
      ).toBe(true);
    }
    expect(report.coverage.exercised).toBeGreaterThan(report.coverage.endpoints * 0.8);
    expect(report.coverage.byEndpoint['sendMessage']).toBe('pass');
    expect(report.coverage.byEndpoint['getSession']).toBe('pass');
    expect(report.results.find((result) => result.name.startsWith('there is no token refresh'))?.status).toBe('pass');
    expect(JSON.parse(JSON.stringify(report))).toMatchObject({ kit: 'backend-conformance', version: 1, ok: true });
  }, 120_000);

  it('read-only: the write checks are skipped, saying why', async () => {
    const report = await runConformance({
      baseUrl: mock.url,
      writes: false,
      only: ['streams', 'uploads'],
      token: mock.token,
    });
    expect(report.summary.fail).toBe(0);
    expect(report.results.filter((result) => result.group === 'streams').every((r) => r.status === 'skip')).toBe(true);
    expect(formatReport(report)).toContain('run with --writes');
  });
});

describe('check:backend against a server that breaks the contract', () => {
  let broken: Server;
  let url = '';
  beforeAll(async () => {
    // A proxy in front of the mock: GET /v1/settings loses a field; an unknown conversation is a bare 404 page; and a
    // stale token refresh is still served (the server-mode transport L.13 removed: the negative control).
    broken = createServer((request, response) => {
      void (async () => {
        const target = new URL(request.url ?? '/', mock.url);
        if (request.method === 'POST' && target.pathname === '/v1/auth/refresh') {
          const tokens = { accessToken: 'a', refreshToken: 'r', accessExpiresAt: '2099-01-01T00:00:00.000Z' };
          response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ tokens }));
          return;
        }
        if (request.method === 'GET' && target.pathname.startsWith('/v1/conversations/conformance-kit-missing-id')) {
          response.writeHead(404, { 'content-type': 'text/html' }).end('<h1>Not Found</h1>');
          return;
        }
        const headers = new Headers();
        for (const [key, value] of Object.entries(request.headers))
          if (typeof value === 'string') headers.set(key, value);
        const upstream = await fetch(target, { method: request.method ?? 'GET', headers });
        let body = Buffer.from(await upstream.arrayBuffer());
        if (target.pathname === '/v1/settings') {
          const settings = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
          // The first field goes missing.
          const [, ...rest] = Object.entries(settings);
          body = Buffer.from(JSON.stringify(Object.fromEntries(rest)));
        }
        response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'text/plain' });
        response.end(body);
      })();
    });
    await new Promise<void>((resolve) => broken.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${String((broken.address() as AddressInfo).port)}`;
  });
  afterAll(async () => {
    broken.closeAllConnections();
    await new Promise((resolve) => broken.close(resolve));
  });

  it('fails the broken checks, with what was seen and how to fix it', async () => {
    const report = await runConformance({
      baseUrl: url,
      writes: false,
      only: ['contract', 'errors'],
      token: mock.token,
    });
    expect(report.ok).toBe(false);
    const failed = report.results.filter((result) => result.status === 'fail');
    const settings = failed.find((result) => result.endpoint === 'getSettings');
    expect(settings?.detail).toMatch(/^unknown: /);
    expect(settings?.hint).toContain('contract type');
    const missing = failed.find(
      (result) => result.name === 'GET /v1/conversations/:conversationId with an unknown id answers the error envelope',
    );
    expect(missing?.detail).toContain('without the error envelope');
    expect(failed.some((result) => result.name === 'every error answer of the run carried the error envelope')).toBe(
      true,
    );
    const text = formatReport(report);
    expect(text).toContain('FAIL:');
    expect(text).toContain('fix: ');
  }, 60_000);

  it('negative control: a server that still serves a token refresh fails the no-refresh check', async () => {
    const report = await runConformance({ baseUrl: url, writes: false, only: ['auth'], token: mock.token });
    const refresh = report.results.find((result) => result.name.startsWith('there is no token refresh'));
    expect(refresh?.status).toBe('fail');
    expect(refresh?.hint).toContain('/v1/auth/refresh must not exist');
    // The same check passes against the mock itself (it serves no refresh).
    const clean = await runConformance({ baseUrl: mock.url, writes: false, only: ['auth'], token: mock.token });
    expect(clean.results.find((result) => result.name.startsWith('there is no token refresh'))?.status).toBe('pass');
  }, 60_000);
});

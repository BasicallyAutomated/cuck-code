/**
 * MCP credentials and OAuth sign-in (D9, D10) on the local app, against fixture servers:
 *
 *   S  a stdio server gets its environment mapping's secret (./testing/env-probe-server.ts says "set"), refused with
 *      the secret's NAME while it is missing, and a value it prints comes back redacted (`[secret:NAME]`);
 *   H  an HTTP server's header template reaches it (./testing/oauth-fixture.ts accepts its `x-api-key`);
 *   O  an HTTP server that demands OAuth: refused "needs a sign-in" before, Connect discovers it (401 →
 *      RFC 9728 → RFC 8414), registers a client (RFC 7591), sends PKCE S256 and the resource (RFC 8707); the callback
 *      stores the tokens; a tool call carries the token; an expired token is refreshed (before the call by the clock,
 *      and once on a 401) and the call succeeds; a revoked one leaves the connection `needs_sign_in`; a forged or
 *      replayed callback is refused;
 *   U  a sign-in is bound to the address it was made for: an entry moved to another origin never carries the old
 *      token there (changed behind the API's back too), and a move through the API drops its sign-ins;
 *   L  no API answer, log line or tool result holds a secret's value, a token or an authorization code.
 *
 * Negative controls (each must flip its check): the state check skipped (`no-state-check`: a forged callback is
 * accepted) and a read that echoes a secret (`echo-secret`: the leak grep finds the value in the answer).
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MCP_OAUTH_CALLBACK_PATH,
  type McpOAuthConnection,
  type McpOAuthStart,
  type McpServerCredentials,
  type McpServerEntry,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { mcpAccessFor } from './access.ts';
import { setCredentialsMutant } from './credentials.ts';
import { setOAuthMutant } from './oauth.ts';
import { startOAuthFixture, type OAuthFixture } from './testing/oauth-fixture.ts';

const PROBE = path.join(import.meta.dirname, 'testing', 'env-probe-server.ts');

describe('MCP credentials and OAuth sign-in (D9, D10; local mode)', () => {
  let t: TestServer;
  let root: string;
  let logFile: string;
  let fixture: OAuthFixture;
  let projectId: string;
  const allowed: string[] = [];
  /** Every API answer's body and every tool result, for the leak grep. */
  const seen: string[] = [];
  /** Every value that must never be seen. */
  const secrets: string[] = [];
  const codes: string[] = [];

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-mcp-auth-'));
    logFile = path.join(root, 'engine.log');
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects'), LOG_LEVEL: 'debug', LOG_FILE: logFile });
    fixture = await startOAuthFixture();
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Auth', source: { kind: 'empty' } }))
      .id;
    // An HTTP server needs the project's network on.
    await call('PATCH', `/v1/code/projects/${projectId}`, { settings: { network: 'custom' } });
  });
  afterAll(async () => {
    await fixture.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    seen.push(response.body);
    if (response.statusCode !== status)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  }

  async function register(body: Record<string, unknown>): Promise<McpServerEntry> {
    const entry = await call<McpServerEntry>('POST', '/v1/mcp-servers', { level: 'org', ...body });
    allowed.push(entry.id);
    await call('POST', '/v1/mcp-servers/allowlist', { serverIds: allowed });
    await call('PATCH', `/v1/code/projects/${projectId}/mcp-servers/${entry.id}`, { enabled: true });
    return entry;
  }

  async function tool(server: string, name: string): Promise<{ ok: boolean; text: string }> {
    const principal = await localPrincipal(t.built.services.db, t.now());
    const answer = await mcpAccessFor(t.built.services, principal).callTool(
      { projectId, sessionId: 'verify', server, tool: name, arguments: {} },
      AbortSignal.timeout(60_000),
    );
    seen.push(JSON.stringify(answer));
    return answer.ok ? { ok: true, text: answer.value.text } : { ok: false, text: answer.message };
  }

  const leaks = (texts: readonly string[], values: readonly string[]): readonly string[] =>
    values.filter((value) => texts.some((text) => text.includes(value)));

  it('S: a stdio server gets its secret in its environment, and a printed value comes back redacted', async () => {
    const entry = await register({
      name: 'envprobe',
      title: 'Env probe',
      transport: 'stdio',
      command: process.execPath,
      args: [PROBE, 'PROBE_TOKEN'],
    });
    await call('PATCH', `/v1/mcp-servers/${entry.id}/credentials`, {
      env: [{ name: 'PROBE_TOKEN', secret: 'PROBE_SECRET' }],
    });
    const missing = await call<McpServerCredentials>('GET', `/v1/mcp-servers/${entry.id}/credentials`);
    expect(missing.missing).toEqual(['PROBE_SECRET']);
    const refused = await tool('envprobe', 'has_env');
    expect(refused.ok).toBe(false);
    expect(refused.text).toContain('PROBE_SECRET');

    const value = `sv-${randomBytes(16).toString('hex')}`;
    secrets.push(value);
    const set = await call<McpServerCredentials>('POST', `/v1/mcp-servers/${entry.id}/secrets`, {
      name: 'PROBE_SECRET',
      value,
    });
    expect(set.secrets.map((secret) => secret.name)).toEqual(['PROBE_SECRET']);
    expect(set.missing).toEqual([]);
    expect(await tool('envprobe', 'has_env')).toEqual({ ok: true, text: 'ENV-PROBE PROBE_TOKEN is set' });
    const leaked = await tool('envprobe', 'leak_env');
    expect(leaked.ok).toBe(true);
    expect(leaked.text).toBe('ENV-VALUE [secret:PROBE_SECRET]');
  });

  it('H: an HTTP server gets its header template filled in', async () => {
    const entry = await register({ name: 'keyed', title: 'Keyed', transport: 'http', url: fixture.mcpUrl });
    await call('PATCH', `/v1/mcp-servers/${entry.id}/credentials`, {
      headers: [{ name: 'X-Api-Key', template: '{{secret:API_KEY}}' }],
    });
    secrets.push(fixture.apiKey);
    await call('POST', `/v1/mcp-servers/${entry.id}/secrets`, { name: 'API_KEY', value: fixture.apiKey });
    expect(await tool('keyed', 'whoami')).toEqual({ ok: true, text: 'WHOAMI ok (key)' });
    expect((await tool('keyed', 'leak_token')).text).toBe('TOKEN [secret:API_KEY]');

    // Negative control: a read that echoes the value is caught by the leak grep.
    const clean = await t.request('GET', `/v1/mcp-servers/${entry.id}/credentials`);
    expect(leaks([clean.body], [fixture.apiKey])).toEqual([]);
    setCredentialsMutant(t.built.services, 'echo-secret');
    try {
      const echoed = await t.request('GET', `/v1/mcp-servers/${entry.id}/credentials`);
      expect(leaks([echoed.body], [fixture.apiKey])).toEqual([fixture.apiKey]);
    } finally {
      setCredentialsMutant(t.built.services, null);
    }
  });

  /** Starts a sign-in and answers the URL the fixture's consent sends the browser back to. */
  async function consent(serverId: string): Promise<{ start: McpOAuthStart; back: URL }> {
    const start = await call<McpOAuthStart>('POST', `/v1/mcp-servers/${serverId}/oauth/start`, {
      returnTo: '/settings/mcp-servers',
    });
    const back = new URL(fixture.approve(start.authorizationUrl));
    codes.push(back.searchParams.get('code') ?? '');
    return { start, back };
  }

  /** A callback whose state was swapped for one the app never made (the attacker's own code and a forged state). */
  async function forgedAccepted(serverId: string): Promise<boolean> {
    const { back } = await consent(serverId);
    back.searchParams.set('state', randomBytes(32).toString('base64url'));
    const answer = await t.request('GET', `${back.pathname}${back.search}`);
    const connection = await call<McpOAuthConnection>('GET', `/v1/mcp-servers/${serverId}/connection`);
    return answer.statusCode === 200 && connection.status === 'connected';
  }

  it('O: Connect signs in by the spec, a call carries the token, refreshes once, and a revoked one needs a sign-in', async () => {
    const entry = await register({ name: 'remote', title: 'Remote', transport: 'http', url: fixture.mcpUrl });
    const before = await tool('remote', 'whoami');
    expect(before.ok).toBe(false);
    expect(before.text).toContain('needs a sign-in');
    expect((await call<McpOAuthConnection>('GET', `/v1/mcp-servers/${entry.id}/connection`)).status).toBe(
      'needs_sign_in',
    );

    // A forged callback is refused; with the state check skipped (the negative control) it would be accepted.
    expect(await forgedAccepted(entry.id)).toBe(false);
    await call('DELETE', `/v1/mcp-servers/${entry.id}/connection`);
    setOAuthMutant(t.built.services, 'no-state-check');
    try {
      expect(await forgedAccepted(entry.id)).toBe(true);
    } finally {
      setOAuthMutant(t.built.services, null);
    }
    await call('DELETE', `/v1/mcp-servers/${entry.id}/connection`);

    const { start, back } = await consent(entry.id);
    const asked = new URL(start.authorizationUrl);
    expect(asked.origin).toBe(fixture.base);
    expect(asked.searchParams.get('code_challenge_method')).toBe('S256');
    expect(asked.searchParams.get('resource')).toBe(fixture.mcpUrl);
    expect(asked.searchParams.get('scope')).toBe('tools');
    expect(new URL(asked.searchParams.get('redirect_uri') ?? '').pathname).toBe(MCP_OAUTH_CALLBACK_PATH);
    const landed = await t.request('GET', `${back.pathname}${back.search}`);
    seen.push(landed.body);
    expect(landed.statusCode).toBe(200);
    expect(landed.body).toContain('Signed in');
    expect(fixture.lastCodeRequest).toEqual({ resource: fixture.mcpUrl, verifierOk: true });
    // The same answer twice: one use.
    expect((await t.request('GET', `${back.pathname}${back.search}`)).statusCode).toBe(400);

    const connected = await call<McpOAuthConnection>('GET', `/v1/mcp-servers/${entry.id}/connection`);
    expect(connected).toMatchObject({
      status: 'connected',
      owner: 'org',
      registration: 'dynamic',
      issuer: fixture.base,
    });
    expect(connected.usedBy.map((project) => project.projectId)).toEqual([projectId]);

    const calls = fixture.counts.mcpCalls;
    expect(await tool('remote', 'whoami')).toEqual({ ok: true, text: 'WHOAMI ok' });
    expect(fixture.counts.mcpCalls).toBe(calls + 1);
    expect((await tool('remote', 'leak_token')).text).toBe('TOKEN [secret:OAUTH_TOKEN]');

    // Ending by the clock: refreshed BEFORE the call.
    t.advance(2 * 3_600_000);
    expect(await tool('remote', 'whoami')).toEqual({ ok: true, text: 'WHOAMI ok' });
    expect(fixture.counts.refresh).toBe(1);
    // Refused by the server (401): refreshed ONCE, the call retried.
    fixture.expireAccessTokens();
    expect(await tool('remote', 'whoami')).toEqual({ ok: true, text: 'WHOAMI ok' });
    expect(fixture.counts.refresh).toBe(2);
    // Revoked: the refresh is refused (invalid_grant), the call too, and the connection needs a sign-in.
    fixture.revokeAll();
    const revoked = await tool('remote', 'whoami');
    expect(revoked.ok).toBe(false);
    expect(revoked.text).toContain('sign in again');
    expect(fixture.counts.refresh).toBe(2);
    expect((await call<McpOAuthConnection>('GET', `/v1/mcp-servers/${entry.id}/connection`)).status).toBe(
      'needs_sign_in',
    );
  });

  it('U: a sign-in is bound to the address it was made for: moved to another origin, its token is never sent there', async () => {
    const entry = await register({ name: 'moved', title: 'Moved', transport: 'http', url: fixture.mcpUrl });
    const { back } = await consent(entry.id);
    expect((await t.request('GET', `${back.pathname}${back.search}`)).statusCode).toBe(200);
    expect(await tool('moved', 'whoami')).toEqual({ ok: true, text: 'WHOAMI ok' });
    // Another origin (the same fixture under another name: it would accept the token, which is what must not reach it).
    const elsewhere = fixture.mcpUrl.replace('127.0.0.1', 'localhost');
    // Changed behind the API's back: the stored token is not bound to the new address, so it is not sent.
    await sql`update code_mcp_servers set url = ${elsewhere} where id = ${entry.id}`.execute(t.built.services.db);
    const behind = await tool('moved', 'whoami');
    expect(behind.ok).toBe(false);
    expect(behind.text).toContain('sign in');
    // Back, connected again, then moved through the API: its sign-ins are dropped and the screens say so.
    await sql`update code_mcp_servers set url = ${fixture.mcpUrl} where id = ${entry.id}`.execute(t.built.services.db);
    const again = await consent(entry.id);
    expect((await t.request('GET', `${again.back.pathname}${again.back.search}`)).statusCode).toBe(200);
    expect(await tool('moved', 'whoami')).toEqual({ ok: true, text: 'WHOAMI ok' });
    await call('PATCH', `/v1/mcp-servers/${entry.id}`, { url: elsewhere });
    expect((await call<McpOAuthConnection>('GET', `/v1/mcp-servers/${entry.id}/connection`)).status).toBe(
      'needs_sign_in',
    );
    expect((await tool('moved', 'whoami')).ok).toBe(false);
  });

  it('L: no answer, log line or tool result holds a secret, a token or a code', async () => {
    await call('GET', '/v1/mcp-servers');
    await call('GET', `/v1/code/projects/${projectId}/mcp-servers`);
    await t.close();
    // The file logger writes asynchronously: give it a moment after the close.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const log = await readFile(logFile, 'utf8');
    expect(log.length).toBeGreaterThan(0);
    const values = [...secrets, ...fixture.issued, ...codes.filter((code) => code !== '')];
    expect(values.length).toBeGreaterThan(5);
    expect(leaks(seen, values)).toEqual([]);
    expect(leaks([log], values)).toEqual([]);
    expect(log).not.toContain('code=fx-code');
  });
});

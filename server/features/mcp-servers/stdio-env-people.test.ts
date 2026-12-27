/**
 * Accounts phase 5 (2026-12-01): a stdio
 * MCP server a session of someone who is not an admin starts never gets this app's own environment (its vendor keys,
 * its settings): only a command's base environment and what the server's own entry names. On the real engine
 * (SQLite) with the env probe (./testing/env-probe-server.ts), the app's process carrying a stand-in vendor key:
 *
 *  - Alice (not an admin) registers the probe in her organisation and calls it in her project: the app's key is not
 *    set for it; a variable her entry maps (from a secret of hers) is;
 *  - the first person's server is as today: the app's key is set.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { McpServerEntry } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders, personPrincipal } from '../../test/people.ts';
import { localPrincipal } from '../auth/local.ts';
import { mcpAccessFor } from './access.ts';

const suite = process.platform === 'linux' ? describe : describe.skip;
const PROBE = new URL('./testing/env-probe-server.ts', import.meta.url).pathname;
const APP_KEY = 'CC_P5_VENDOR_API_KEY';

suite('a non-admin’s stdio MCP server never gets the app’s environment (accounts phase 5)', () => {
  let t: TestServer;
  let root: string;
  let alice: { readonly id: string; readonly org: string };
  const before = process.env[APP_KEY];

  type Who = 'alice' | 'owner';
  const as = (who: Who) =>
    who === 'owner' ? { token: t.local.accessToken } : { headers: personHeaders(alice.id, alice.org) };
  async function call<T>(who: Who, method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, { ...as(who), ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  }

  /** The probe registered by `who` in their organisation, mapped to a secret of theirs, enabled in a new project. */
  async function probeOf(
    who: Who,
    name: string,
    variable: string = APP_KEY,
  ): Promise<{ readonly projectId: string; readonly entryId: string }> {
    const project = await call<{ id: string }>(who, 'POST', '/v1/code/projects', {
      name: `${name}-project`,
      source: { kind: 'empty' },
    });
    const entry = await call<McpServerEntry>(who, 'POST', '/v1/mcp-servers', {
      level: 'org',
      name,
      title: name,
      transport: 'stdio',
      command: process.execPath,
      args: [PROBE, variable],
    });
    await call(who, 'POST', '/v1/mcp-servers/allowlist', { serverIds: [entry.id] });
    await call(who, 'PATCH', `/v1/code/projects/${project.id}/mcp-servers/${entry.id}`, { enabled: true });
    return { projectId: project.id, entryId: entry.id };
  }

  const ask = async (principal: Principal, projectId: string, server: string): Promise<string> => {
    const answer = await mcpAccessFor(t.built.services, principal).callTool(
      { projectId, sessionId: 'verify', server, tool: 'has_env', arguments: {} },
      AbortSignal.timeout(60_000),
    );
    return answer.ok ? answer.value.text : `refused: ${answer.message}`;
  };

  beforeAll(async () => {
    process.env[APP_KEY] = `sk-${randomBytes(12).toString('hex')}`;
    root = await mkdtemp(path.join(tmpdir(), 'cc-mcp-env-people-'));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    const org = await addOrg(t.handle.db, 'Alice (personal)', true);
    alice = { id: await addPerson(t.handle.db, { name: 'Alice', orgs: [{ orgId: org, role: 'owner' }] }), org };
  });
  afterAll(async () => {
    if (before === undefined) Reflect.deleteProperty(process.env, APP_KEY);
    else process.env[APP_KEY] = before;
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('Alice’s probe does not see the app’s key', async () => {
    const { projectId } = await probeOf('alice', 'aliceprobe');
    const principal = await personPrincipal(t.handle.db, alice.id, t.now(), alice.org);
    expect(await ask(principal, projectId, 'aliceprobe')).toBe(`ENV-PROBE ${APP_KEY} is not set`);
  });

  it('what her entry maps still reaches her probe', async () => {
    const mapped = await probeOf('alice', 'alicemapped', 'PROBE_MAPPED');
    await call('alice', 'PATCH', `/v1/mcp-servers/${mapped.entryId}/credentials`, {
      env: [{ name: 'PROBE_MAPPED', secret: 'MAPPED_SECRET' }],
    });
    await call('alice', 'POST', `/v1/mcp-servers/${mapped.entryId}/secrets`, {
      name: 'MAPPED_SECRET',
      value: 'mapped-value',
    });
    const principal = await personPrincipal(t.handle.db, alice.id, t.now(), alice.org);
    expect(await ask(principal, mapped.projectId, 'alicemapped')).toBe('ENV-PROBE PROBE_MAPPED is set');
  });

  it('the first person’s probe sees it, as today', async () => {
    const { projectId } = await probeOf('owner', 'ownprobe');
    expect(await ask(await localPrincipal(t.handle.db, t.now()), projectId, 'ownprobe')).toBe(
      `ENV-PROBE ${APP_KEY} is set`,
    );
  });
});

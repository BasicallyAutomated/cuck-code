/**
 * The MCP server in LOCAL mode (SQLite, LOCAL_MODULES, the one person; L.5, A4e.1/A4e.3/A4e.7/A4e.10 local): the
 * launch token over loopback acts as the local person through this app's own connection (every project, every write
 * scope, an approval-needing write still asks); a connection made in Settings keeps its token, reaches only the
 * projects it names, and answers only on a loopback Host; `whoami` names the local user. The old hosted database side is
 * ./verify-mcp-write-scopes.test.ts; the real app is ../memory/verify-local-memory.test.ts.
 */
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { McpConnectionCreated, McpConnectionList, SharedMemory } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { LAUNCH_CONNECTION_ID } from './local.ts';

const TOKEN = randomBytes(24).toString('hex');

interface Answer {
  readonly status: number;
  readonly isError: boolean;
  readonly data: Readonly<Record<string, unknown>>;
  readonly text: string;
}

describe('mcp (local mode, sqlite)', () => {
  let t: TestServer;
  let projectA: string;
  let projectB: string;

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
    const make = async (name: string) =>
      (await call<{ id: string }>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).id;
    projectA = await make('Alpha');
    projectB = await make('Beta');
  });
  afterAll(async () => t.close());

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== status)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  }

  /** One MCP session over the endpoint, as `token` from `host`. */
  async function session(token: string, host = 'localhost:4000', extra: Readonly<Record<string, string>> = {}) {
    let id = '';
    const post = (body: unknown) =>
      t.request('POST', '/mcp', {
        token,
        body: body as Record<string, unknown>,
        headers: {
          host,
          ...extra,
          accept: 'application/json, text/event-stream',
          ...(id === '' ? {} : { 'mcp-session-id': id }),
        },
      });
    const init = await post({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } },
    });
    if (init.statusCode !== 200) return { status: init.statusCode, tools: null, call: null };
    id = String(init.headers['mcp-session-id']);
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const listed = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tools = listed.json<{ result: { tools: { name: string }[] } }>().result.tools.map((tool) => tool.name);
    const callTool = async (name: string, args: Record<string, unknown>): Promise<Answer> => {
      const response = await post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } });
      const body = response.json<{
        result?: { isError: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
      }>();
      return {
        status: response.statusCode,
        isError: body.result?.isError ?? true,
        data: body.result?.structuredContent ?? {},
        text: body.result?.content[0]?.text ?? '',
      };
    };
    return { status: 200, tools, call: callTool };
  }

  it('refuses a call with no token, or with a token that is neither the launch token nor a connection', async () => {
    expect((await t.request('POST', '/mcp', { body: { jsonrpc: '2.0', id: 1, method: 'ping' } })).statusCode).toBe(401);
    expect((await session(randomBytes(24).toString('hex'))).status).toBe(401);
  });

  it('the launch token: the local person through the app, every project and every scope', async () => {
    const mcp = await session(TOKEN);
    expect(mcp.tools).toEqual(expect.arrayContaining(['whoami', 'list_projects', 'recall_memory', 'rename_project']));
    const who = await mcp.call?.('whoami', {});
    expect(who?.data).toMatchObject({
      user: { id: LOCAL_USER_ID },
      connection: { id: LAUNCH_CONNECTION_ID },
      workspaces: [{ id: LOCAL_ORG_ID, roleId: 'owner' }],
      everyProject: true,
      writeScopes: ['code.projects.write', 'code.sessions', 'code.machines', 'code.memory'],
    });
    const listed = await mcp.call?.('list_projects', {});
    const ids = (listed?.data['projects'] as { id: string }[]).map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining([projectA, projectB]));
    const renamed = await mcp.call?.('rename_project', { projectId: projectB, name: 'Beta two' });
    expect(renamed?.isError, renamed?.text).toBe(false);
    // An approval-needing write asks first: with no elicitation, a card in the app (local mode's step-up).
    const asked = await mcp.call?.('set_project_test_command', { projectId: projectA, testCommand: 'npm test' });
    expect(asked?.isError, asked?.text).toBe(false);
    expect(asked?.data).toMatchObject({ done: false });
    expect(typeof asked?.data['approvalId']).toBe('string');
  });

  it('remember through `cuck mcp --project` takes the confirmed area holding the run’s focus folder (areas)', async () => {
    const dir = (
      await openForCode(t.handle.db, t.built.services, await localPrincipal(t.handle.db, t.now()), projectA, 'read')
    ).dir;
    await mkdir(join(dir, 'plugins', 'dice'), { recursive: true });
    await call('POST', `/v1/code/projects/${projectA}/areas`, { path: 'plugins/dice' });
    const focused = await session(TOKEN, 'localhost:4000', {
      'x-code-project': projectA,
      'x-code-focus': encodeURIComponent('plugins/dice/src'),
    });
    const there = await focused.call?.('remember', { text: 'Dice rolls are seeded per table.', scope: 'project' });
    expect(there?.isError, there?.text).toBe(false);
    expect(there?.data).toMatchObject({ anchor: { kind: 'project', id: projectA }, area: 'plugins/dice' });
    // An explicit null is the whole project; no focus header is the whole project too.
    const whole = await focused.call?.('remember', { text: 'The repo uses pnpm.', scope: 'project', area: null });
    expect(whole?.data).toMatchObject({ area: null });
    const plain = await session(TOKEN, 'localhost:4000', { 'x-code-project': projectA });
    const none = await plain.call?.('remember', { text: 'Releases are tagged by hand.', scope: 'project' });
    expect(none?.data).toMatchObject({ anchor: { kind: 'project', id: projectA }, area: null });
  });

  it('a Settings connection reaches the projects it names only, on loopback only', async () => {
    const none = await t.request('POST', '/v1/mcp/connections', {
      token: TOKEN,
      body: { label: 'Everything', client: 'claude-code', orgIds: [LOCAL_ORG_ID] },
    });
    expect(none.statusCode).toBe(400);
    const made = await call<McpConnectionCreated>('POST', '/v1/mcp/connections', {
      label: 'Alpha only',
      client: 'claude-code',
      orgIds: [LOCAL_ORG_ID],
      projectIds: [projectA],
    });
    const listed = await call<McpConnectionList>('GET', '/v1/mcp/connections');
    expect(listed.connections.map((c) => c.id)).toEqual([made.connection.id]);
    expect(
      (await t.request('DELETE', `/v1/mcp/connections/${LAUNCH_CONNECTION_ID}`, { token: TOKEN })).statusCode,
    ).toBe(404);

    expect((await session(made.token, 'evil.example')).status).toBe(401);
    const mcp = await session(made.token);
    expect(mcp.tools).toContain('recall_memory');
    expect(mcp.tools).not.toContain('rename_project');
    const projects = await mcp.call?.('list_projects', {});
    expect((projects?.data['projects'] as { id: string }[]).map((p) => p.id)).toEqual([projectA]);
    expect((await mcp.call?.('get_project', { projectId: projectB }))?.isError).toBe(true);

    // Notes: one per project. The connection recalls A's and never B's, asked or not.
    const note = async (projectId: string, text: string) =>
      call<SharedMemory>('POST', '/v1/memory/items', { text, kind: 'fact', scope: 'project', projectId });
    const inA = await note(projectA, 'The alpha deploy window is Tuesday');
    const inB = await note(projectB, 'The beta deploy window is Wednesday');
    const recalled = await mcp.call?.('recall_memory', { query: 'deploy window' });
    expect((recalled?.data['notes'] as { id: string }[]).map((n) => n.id)).toEqual([inA.id]);
    expect((await mcp.call?.('recall_memory', { query: 'deploy window', projectId: projectB }))?.isError).toBe(true);
    // The launch token reaches both; naming a project narrows to it.
    const launch = await session(TOKEN);
    const both = await launch.call?.('recall_memory', { query: 'deploy window' });
    expect((both?.data['notes'] as { id: string }[]).map((n) => n.id).sort()).toEqual([inA.id, inB.id].sort());
    const onlyB = await launch.call?.('recall_memory', { query: 'deploy window', projectId: projectB });
    expect((onlyB?.data['notes'] as { id: string }[]).map((n) => n.id)).toEqual([inB.id]);
  });
});

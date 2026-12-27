/**
 * Skills, hooks, the tool library and outside MCP servers in LOCAL mode (SQLite, LOCAL_MODULES, the one person; L.5):
 * the endpoints of ./verify-skills.test.ts, ../hooks/verify-hooks.ts, ../tools/verify-tool-promotion.ts and
 * ../mcp-servers/verify-mcp-servers.test.ts (all the old hosted database) on the local app's file. Their running in a session turn
 * is ../memory/verify-local-memory.test.ts (the real app).
 */
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeHook,
  CodeHookList,
  CodeSkill,
  CodeSkillList,
  McpRegistry,
  McpServerEntry,
  ProjectMcpServers,
  ToolLibrary,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';

describe('skills, hooks, the tool library and MCP servers (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-extensions-local-'));
    t = await testServer({ PROJECTS_ROOT: root });
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Ext', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    if (response.statusCode !== status)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  }

  it('saves a project skill (a new version on each save), lists it and deletes it', async () => {
    const body = {
      level: 'project',
      name: 'release-notes',
      description: 'Write release notes from the merged changes.',
      body: 'List every merged change, grouped by area.',
      allowedTools: ['read_file'],
    };
    const first = await call<CodeSkill>('POST', `/v1/code/projects/${projectId}/skills`, body);
    expect(first).toMatchObject({ name: 'release-notes', level: 'project', version: 1, allowedTools: ['read_file'] });
    const second = await call<CodeSkill>('POST', `/v1/code/projects/${projectId}/skills`, { ...body, body: 'v2' });
    expect(second.version).toBe(2);
    const listed = await call<CodeSkillList>('GET', `/v1/code/projects/${projectId}/skills`);
    expect(listed.skills.map((skill) => [skill.name, skill.version])).toEqual([['release-notes', 2]]);
    // A name SQLite's schema cannot check (no regular expressions) is still refused by the request's shape.
    const bad = await t.request('POST', `/v1/code/projects/${projectId}/skills`, {
      body: { ...body, name: 'Bad Name' },
    });
    expect(bad.statusCode).toBe(400);
    await call('DELETE', `/v1/code/projects/${projectId}/skills/${second.id}`);
    expect((await call<CodeSkillList>('GET', `/v1/code/projects/${projectId}/skills`)).skills).toEqual([]);
  });

  it('adds a hook switched off, enables it only after a review of its exact command, and lists it', async () => {
    const command = 'echo reviewed';
    const hook = await call<CodeHook>('POST', `/v1/code/projects/${projectId}/hooks`, {
      event: 'UserPromptSubmit',
      matcher: null,
      command,
      timeoutMs: 5000,
      required: false,
      enabled: false,
    });
    expect(hook.enabled).toBe(false);
    const sha = createHash('sha256').update(command).digest('hex');
    const wrong = await t.request('POST', `/v1/code/projects/${projectId}/hooks/${hook.id}/review`, {
      body: { commandSha256: '0'.repeat(64), enable: true },
    });
    expect(wrong.statusCode).toBe(409);
    const reviewed = await call<CodeHook>('POST', `/v1/code/projects/${projectId}/hooks/${hook.id}/review`, {
      commandSha256: sha,
      enable: true,
    });
    expect(reviewed.enabled).toBe(true);
    const listed = await call<CodeHookList>('GET', `/v1/code/projects/${projectId}/hooks`);
    expect(listed.hooks.map((h) => [h.id, h.enabled])).toEqual([[hook.id, true]]);
    await call('DELETE', `/v1/code/projects/${projectId}/hooks/${hook.id}`);
  });

  it('answers the tool library (no versions yet, no written tools)', async () => {
    const library = await call<ToolLibrary>('GET', `/v1/code/projects/${projectId}/tool-library`);
    expect(library.tools).toEqual([]);
    expect(library.candidates).toEqual([]);
  });

  it("registers the app's MCP server, allowlists it and turns it on for the project", async () => {
    // Local mode's one organisation is the app: its servers are organisation entries, on its allowlist.
    const entry = await call<McpServerEntry>('POST', '/v1/mcp-servers', {
      level: 'org',
      name: 'notes',
      title: 'Notes',
      transport: 'stdio',
      command: 'notes-mcp',
      args: ['--read-only'],
    });
    expect(entry).toMatchObject({ level: 'org', name: 'notes', args: ['--read-only'] });
    const refused = await t.request('PATCH', `/v1/code/projects/${projectId}/mcp-servers/${entry.id}`, {
      body: { enabled: true },
    });
    expect(refused.statusCode).toBe(403);
    await call('POST', '/v1/mcp-servers/allowlist', { serverIds: [entry.id] });
    const registry = await call<McpRegistry>('GET', '/v1/mcp-servers');
    expect(registry.entries.map((server) => server.name)).toContain('notes');
    const enabled = await call<ProjectMcpServers>('PATCH', `/v1/code/projects/${projectId}/mcp-servers/${entry.id}`, {
      enabled: true,
    });
    expect(enabled.servers.find((server) => server.entry.id === entry.id)?.enabled).toBe(true);
    const again = await call<ProjectMcpServers>('GET', `/v1/code/projects/${projectId}/mcp-servers`);
    expect(again.servers.find((server) => server.entry.id === entry.id)?.enabled).toBe(true);
  });

  it('refuses a second MCP server of the same name at a level as a conflict, never a 500 (L.13)', async () => {
    // SQLite's unique violation is the only one since L.13: the old hosted database's 23505 never arrives.
    const body = { level: 'org', name: 'twice', title: 'Twice', transport: 'stdio', command: 'twice-mcp' };
    await call<McpServerEntry>('POST', '/v1/mcp-servers', body);
    expect((await t.request('POST', '/v1/mcp-servers', { body })).statusCode).toBe(409);
    // A hub entry (the app's own) is refused the same way.
    const hub = { ...body, level: 'hub', name: 'hub-twice' };
    expect((await call<McpServerEntry>('POST', '/v1/mcp-servers', hub)).level).toBe('hub');
    expect((await t.request('POST', '/v1/mcp-servers', { body: hub })).statusCode).toBe(409);
  });
});

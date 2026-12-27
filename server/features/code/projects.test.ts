/**
 * Coding projects over HTTP (A1.3), on SQLite.
 * There is one person, so one scope of visibility (the archived hosted build's scopes: archive/server-mode).
 */
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CursorPage } from '../../../src/api/contract/index.ts';
import { testServer, type Signed, type TestServer } from '../../test/harness.ts';

describe(`code projects`, () => {
  let t: TestServer;
  let me: Signed;
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'projects-root-'));
    t = await testServer({ PROJECTS_ROOT: root });
    me = t.local;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const call = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: me.accessToken, ...(body === undefined ? {} : { body }) });

  it('creates an organisation project by default, with the defaults and its folder under the root', async () => {
    const response = await call('POST', '/v1/code/projects', { name: '  Tiny math  ', source: { kind: 'empty' } });
    expect(response.statusCode).toBe(200);
    const project = response.json<CodeProject>();
    expect(project).toMatchObject({
      scope: 'org',
      name: 'Tiny math',
      description: '',
      permissionMode: 'ask',
      // An empty folder is a repository from the start, on main (overnight 2026-11-19).
      branch: 'main',
      lastOpenedAt: null,
      settings: {
        testCommand: null,
        allowCommands: [],
        denyCommands: [],
        protectedPaths: [],
        runGitHooks: false,
        network: 'off',
        networkAllow: [],
        networkBlock: [],
      },
    });
    // L.14: the project's folder is its readable name under the projects root.
    const folders = await stat(join(root, 'Tiny math')).then((info) => info.isDirectory());
    expect(folders).toBe(true);
    expect(await stat(join(root, 'Tiny math', '.git')).then((info) => info.isDirectory())).toBe(true);
  });

  it('creates a personal project, opens it (lastOpenedAt) and changes it', async () => {
    const created = (
      await call('POST', '/v1/code/projects', {
        name: 'Mine',
        scope: 'personal',
        source: { kind: 'empty' },
        settings: { testCommand: 'pnpm test' },
      })
    ).json<CodeProject>();
    expect(created.scope).toBe('personal');
    expect((await stat(join(root, 'Mine'))).isDirectory()).toBe(true);
    const opened = (await call('GET', `/v1/code/projects/${created.id}`)).json<CodeProject>();
    expect(opened.lastOpenedAt).not.toBeNull();
    const changed = await call('PATCH', `/v1/code/projects/${created.id}`, {
      name: 'Mine, renamed',
      permissionMode: 'acceptEdits',
      settings: { runGitHooks: true },
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json<CodeProject>()).toMatchObject({
      name: 'Mine, renamed',
      permissionMode: 'acceptEdits',
      settings: { testCommand: 'pnpm test', runGitHooks: true },
    });
  });

  it('pages the list newest first by change, with cursors that continue', async () => {
    for (const name of ['p1', 'p2', 'p3']) {
      t.advance(10);
      expect((await call('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).statusCode).toBe(200);
    }
    const first = (await call('GET', '/v1/code/projects?limit=2')).json<CursorPage<CodeProject>>();
    expect(first.data).toHaveLength(2);
    expect(first.prevCursor).not.toBeNull();
    const older = (
      await call('GET', `/v1/code/projects?limit=50&before=${encodeURIComponent(first.prevCursor ?? '')}`)
    ).json<CursorPage<CodeProject>>();
    const all = [...older.data, ...first.data].map((project) => project.name);
    expect(all.slice(-3)).toEqual(['p1', 'p2', 'p3']);
    expect(new Set(all).size).toBe(all.length);
  });

  it('refuses a blank name, an unknown id and bypass (no grant); a server-wide project is the person’s (L.13)', async () => {
    expect((await call('POST', '/v1/code/projects', { name: ' ', source: { kind: 'empty' } })).statusCode).toBe(400);
    expect((await call('GET', '/v1/code/projects/00000000-0000-4000-8000-00000000abcd')).statusCode).toBe(404);
    expect((await call('GET', '/v1/code/projects/not-a-uuid')).statusCode).toBe(404);
    const server = await call('POST', '/v1/code/projects', { name: 'S', scope: 'server', source: { kind: 'empty' } });
    expect(server.statusCode).toBe(200);
    const bypass = await call('POST', '/v1/code/projects', {
      name: 'B',
      permissionMode: 'bypass',
      source: { kind: 'empty' },
    });
    expect(bypass.statusCode).toBe(403);
  });
});

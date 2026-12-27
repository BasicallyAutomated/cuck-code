/**
 * A file's last writer keeps the model the turn ran on (backlog subagent-provenance-not-system-provided): the turn's
 * host (./hosting.ts › turnHost) notes each write with the model the reply runs on, read at the write, so
 * `writerOf` answers it. Before: 43e808167 let `noteFolderEdits` take a model, but turnHost never passed one (null).
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import type { CodeSession } from '../../../src/api/contract/index.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { sessionTreeDir } from '../acceptance/host.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { writerOf } from './folder-edits.ts';
import { turnHost, type SessionHosting } from './hosting.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('a write through a turn’s host', () => {
  let t: TestServer;
  let folder: string;

  beforeAll(async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'edits-model-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: folder }, LOCAL_MODULES);
  });
  afterAll(async () => {
    await t.close();
    await rm(folder, { recursive: true, force: true });
  });

  it('is noted with the model the turn runs on at the time', async () => {
    const project = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Edits', source: { kind: 'empty' } },
    });
    const projectId = project.json<{ id: string }>().id;
    const started = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      token: TOKEN,
      body: { toolHost: 'server', permissionMode: 'ask', title: 'writer' },
    });
    const sessionId = started.json<CodeSession>().id;
    const principal = await localPrincipal(t.handle.db, t.now());
    const host = {
      hello: () => Promise.resolve({}),
      subscribe: () => () => undefined,
      call: () => Promise.resolve({ ok: true, value: 'written' }),
      dispose: () => Promise.resolve(),
    } as unknown as ToolHost;
    const hosting = {
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    } as unknown as SessionHosting;
    let model: string | null = 'anthropic/claude-sonnet-5-5';
    const opened = await turnHost(t.built.services, hosting, principal, projectId, sessionId, () => model);
    if (!('host' in opened)) throw new Error('expected a host');
    const write = (file: string) =>
      opened.host.call({ id: file, tool: 'fs.write', input: { path: file, content: 'x' } });

    await write('a.txt');
    model = 'qwen/qwen-3.8';
    await write('b.txt');
    const services = t.built.services;
    const workspace = await withTenant(
      services.db,
      { userId: principal.userId, orgId: principal.org?.id ?? null },
      (db) => openForCode(db, services, principal, projectId, 'read'),
    );
    const root = await sessionTreeDir(services, workspace, sessionId);
    expect(['a.txt', 'b.txt'].map((file) => writerOf(services, projectId, path.join(root, file))?.modelId)).toEqual([
      'anthropic/claude-sonnet-5-5',
      'qwen/qwen-3.8',
    ]);
  });
});

/**
 * Starters in LOCAL mode (L.7, A5.8), on SQLite with the local app's modules and its one person: the built-in starters
 * are listed, the person's own starter is published (its files and tags stored as JSON) and listed first, and a
 * project started from it (and from a built-in one) has its files and AGENTS.md in its folder. The levels across
 * people and organisations are ./starters.test.ts on the old hosted database.
 */
import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeStarterGallery, CodeStarterStarted, CodeStarterSummary } from '../../../src/api/contract/index.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { LOCAL_MODULES } from '../index.ts';
import { HUB_STARTER_IDS, HUB_STARTERS } from './hub.ts';

const TOKEN = 'local-starters-token-0123456789abcdef01234';

describe('starters (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  const call = async <T>(method: string, url: string, body?: unknown, status = 200): Promise<T> => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  };
  const fileOf = async (projectId: string, relative: string): Promise<string> => {
    const principal = await localPrincipal(t.handle.db, new Date());
    const open = await withTenant(t.built.services.db, { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID }, (db) =>
      openForCode(db, t.built.services, principal, projectId, 'read'),
    );
    return readFile(path.join(open.dir, relative), 'utf8');
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-starters-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
  }, 60_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('publishes the person’s own starter, lists it first, and starts a project from it', async () => {
    const mine = await call<CodeStarterSummary>('POST', '/v1/code/starters', {
      level: 'personal',
      kind: 'project',
      title: 'My tool',
      description: 'mine',
      instructions: '# My tool\n',
      files: [{ path: 'src/main.ts', content: "export const name = 'mine';\n" }],
      tags: ['cli', 'mine'],
    });
    const gallery = await call<CodeStarterGallery>('GET', '/v1/code/starters');
    expect(gallery.starters[0]?.id).toBe(mine.id);
    expect(gallery.starters.find((starter) => starter.id === mine.id)?.tags).toEqual(['cli', 'mine']);
    expect(gallery.starters.map((starter) => starter.id)).toEqual(
      expect.arrayContaining(Object.values(HUB_STARTER_IDS)),
    );
    const started = await call<CodeStarterStarted>('POST', `/v1/code/starters/${mine.id}/projects`, {
      name: 'From mine',
    });
    expect(started.files).toEqual(['src/main.ts', 'AGENTS.md']);
    expect(await fileOf(started.projectId, 'src/main.ts')).toBe("export const name = 'mine';\n");
    expect(await fileOf(started.projectId, 'AGENTS.md')).toBe('# My tool\n');
  });

  it('starts a project from a built-in starter, byte for byte', async () => {
    const starter = HUB_STARTERS[0];
    if (starter === undefined) throw new Error('no built-in starter');
    const started = await call<CodeStarterStarted>('POST', `/v1/code/starters/${starter.id}/projects`, {
      name: starter.title,
    });
    for (const file of starter.files) expect(await fileOf(started.projectId, file.path)).toBe(file.content);
  });
});

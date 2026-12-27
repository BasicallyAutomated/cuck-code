/**
 * P.17, hub → app (./hub-bridge.ts › answerHubRecall): the local app (LOCAL_MODULES on SQLite, routes through
 * `app.inject`) answers the hub's `memory.recall` with only what its person may see over the projects the hub may
 * reach: a project hidden from the hub is not searched, and naming it answers no notes. app → hub: `hubRecall` says
 * why there is nothing (not linked, no transport yet) instead of an empty list, and keeps only plain, capped notes.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, SharedMemory } from '../../../src/api/contract/index.ts';
import { buildApp, migrationSources, type BuiltApp } from '../../core/app.ts';
import { loadConfig } from '../../core/config.ts';
import { createDb, type DbHandle } from '../../core/db/port.ts';
import { LOCAL_MODULES } from '../index.ts';
import { answerHubRecall, cleanHubNotes, hubRecall, setHubMemoryReader } from './hub-bridge.ts';

describe('P.17: the memory bridge, the app’s half', () => {
  let dir: string;
  let handle: DbHandle;
  let built: BuiltApp;
  let alpha: string;
  let beta: string;

  const call = async <T>(method: 'GET' | 'POST', url: string, body?: Record<string, unknown>): Promise<T> => {
    const res = await built.app.inject({ method, url, ...(body === undefined ? {} : { payload: body }) });
    if (res.statusCode !== 200) throw new Error(`${method} ${url}: ${String(res.statusCode)} ${res.body}`);
    return res.json<T>();
  };
  const note = (text: string, scope: 'person' | 'project', projectId?: string) =>
    call<SharedMemory>('POST', '/v1/memory/items', {
      text,
      kind: 'fact',
      scope,
      ...(projectId === undefined ? {} : { projectId }),
    });

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'hub-bridge-'));
    const file = join(dir, 'local.db');
    handle = createDb({ url: file });
    await handle.migrate(migrationSources(LOCAL_MODULES));
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: `sqlite:${file}`,
      SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
      MAIL_DRIVER: 'memory',
      JOBS_ENABLED: 'false',
      RATE_LIMIT_PER_MINUTE: '0',
      RATE_LIMIT_AUTH_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
    });
    built = buildApp({ config, database: handle, modules: LOCAL_MODULES });
    await built.app.ready();
    alpha = (await call<CodeProject>('POST', '/v1/code/projects', { name: 'Alpha', source: { kind: 'empty' } })).id;
    beta = (await call<CodeProject>('POST', '/v1/code/projects', { name: 'Beta', source: { kind: 'empty' } })).id;
  });

  afterAll(async () => {
    setHubMemoryReader(null);
    await built.app.close();
    await handle.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('answers the hub with the person’s notes over the projects it may reach only', async () => {
    const shared = await note('The release train leaves on Thursdays', 'project', alpha);
    const hidden = await note('The release train for the secret rewrite leaves on Fridays', 'project', beta);
    const own = await note('I like the release notes short', 'person');
    const answer = await answerHubRecall(built.services, { query: 'release train notes' }, [alpha]);
    const ids = answer.notes.map((item) => item.id);
    expect(ids).toContain(shared.id);
    expect(ids).toContain(own.id);
    // Negative control: the same notes with the hidden project in reach would include it.
    expect(ids).not.toContain(hidden.id);
    const wider = await answerHubRecall(built.services, { query: 'release train notes' }, [alpha, beta]);
    expect(wider.notes.map((item) => item.id)).toContain(hidden.id);
    // Naming a project the hub may not reach answers no notes at all.
    expect((await answerHubRecall(built.services, { query: 'release', projectId: beta }, [alpha])).notes).toEqual([]);
  });

  it('a recall of the hub says why there is nothing, and keeps only plain capped notes', async () => {
    setHubMemoryReader(null);
    const signal = new AbortController().signal;
    // The local app here is not linked.
    expect(await hubRecall(built.services, { query: 'x', limit: 4 }, signal)).toEqual({
      kind: 'unavailable',
      reason: 'not-linked',
    });
    setHubMemoryReader({ linked: () => Promise.resolve(true), read: null });
    expect(await hubRecall(built.services, { query: 'x', limit: 4 }, signal)).toEqual({
      kind: 'unavailable',
      reason: 'no-transport',
    });
    setHubMemoryReader({ linked: () => Promise.resolve(true), read: () => Promise.reject(new Error('down')) });
    expect(await hubRecall(built.services, { query: 'x', limit: 4 }, signal)).toEqual({
      kind: 'unavailable',
      reason: 'failed',
    });
    expect(
      cleanHubNotes([
        { id: 'a', text: 'kept', kind: 'fact', category: 'Equipment' },
        { id: 'b', text: '' },
        { text: 'no id' },
        'not a note',
        { id: 'c', text: 'x'.repeat(900) },
      ]).map((item) => [item.id, item.text.length]),
    ).toEqual([
      ['a', 4],
      ['c', 500],
    ]);
  });
});

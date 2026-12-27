/**
 * Shared memory and project documents (SQLite, LOCAL_MODULES, the one person; L.5): vectors as BLOBs and in-process
 * BM25 over the visible rows (./local-store.ts); the real app (server/main.ts) is ./verify-local-memory.test.ts.
 *
 *  - the SQLite store passes the storage conformance suite;
 *  - the six endpoints on SQLite: a note saved, listed with counts and a text filter, corrected (history kept),
 *    forgotten; the embed job stores a vector, and recall finds a note by its meaning alone and by its words alone;
 *  - a project's documents: written, listed, recalled for that project only.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { retrieve, TestEmbedder, type Anchor } from '@cuckcode/memory';
import { CONFORMANCE_CASES } from '@cuckcode/memory/testing';
import type {
  ProjectDocuments,
  SharedMemory,
  SharedMemoryDetail,
  SharedMemoryPage,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { documentsDb } from './documents/repo.ts';
import { ProjectDocumentsService } from './documents/service.ts';
import { callerOf } from './engine.ts';
import { engineFor } from './engine-for.ts';
import { LocalMemoryStore } from './local-store.ts';
import { createMemoryModule } from './module.ts';
import { projectIdsFromMembership } from './project-membership.ts';

const embedder = new TestEmbedder({ dimensions: 768, concepts: { car: ['automobile', 'vehicle', 'sedan'] } });

describe('memory (local mode, sqlite)', () => {
  let t: TestServer;
  let projectA: string;
  let projectB: string;

  beforeAll(async () => {
    const modules = LOCAL_MODULES.map((module) =>
      module.id === 'memory' ? createMemoryModule({ projectIdsFor: projectIdsFromMembership, embedder }) : module,
    );
    t = await testServer({}, modules);
    const make = async (name: string) =>
      (await call<{ id: string }>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).id;
    projectA = await make('Alpha');
    projectB = await make('Beta');
  });
  afterAll(async () => t.close());

  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  }

  describe('the SQLite store passes the storage conformance suite', () => {
    for (const c of CONFORMANCE_CASES) {
      it(c.name, async () => {
        const org = randomUUID();
        await sql`insert into orgs (id, name) values (${org}, ${`conformance-${org.slice(0, 8)}`})`.execute(
          t.handle.db,
        );
        await c.run(new LocalMemoryStore(t.handle.db, org));
      });
    }
  });

  it('saves, lists (with counts and a text filter), corrects and forgets a note', async () => {
    const note = await call<SharedMemory>('POST', '/v1/memory/items', {
      text: 'Releases are cut on Thursdays',
      kind: 'fact',
      scope: 'person',
    });
    expect(note).toMatchObject({ status: 'published', canEdit: true });
    const page = await call<SharedMemoryPage>('GET', '/v1/memory/items?scope=mine&q=THURSDAY');
    expect(page.memories.map((m) => m.id)).toEqual([note.id]);
    expect(page.counts.published).toBeGreaterThanOrEqual(1);
    // A `%` in the filter is taken literally: it matches nothing here.
    expect((await call<SharedMemoryPage>('GET', '/v1/memory/items?scope=mine&q=%25')).memories).toEqual([]);

    const corrected = await call<SharedMemory>('PATCH', `/v1/memory/items/${note.id}`, {
      text: 'Releases are cut on Fridays',
    });
    expect(corrected.id).not.toBe(note.id);
    const old = await call<SharedMemoryDetail>('GET', `/v1/memory/items/${note.id}`);
    expect(old.memory.status).toBe('superseded');
    expect(old.revisions.map((r) => r.change)).toEqual(['create', 'supersede']);

    const forgotten = await call<SharedMemory>('DELETE', `/v1/memory/items/${corrected.id}`);
    expect(forgotten.status).toBe('forgotten');
  });

  it("keeps a project note's area (migration 0005), and refuses an area on a note that is not a project's", async () => {
    const scoped = await call<SharedMemory>('POST', '/v1/memory/items', {
      text: 'The tabletop plugin draws through the hub renderer',
      kind: 'fact',
      scope: 'project',
      projectId: projectA,
      area: 'plugins/tabletop',
    });
    expect(scoped.area).toBe('plugins/tabletop');
    const detail = await call<SharedMemoryDetail>('GET', `/v1/memory/items/${scoped.id}`);
    expect(detail.memory.area).toBe('plugins/tabletop');
    const row = await sql<{ area: string | null }>`select area from memory_items where id = ${scoped.id}`.execute(
      t.handle.db,
    );
    expect(row.rows[0]?.area).toBe('plugins/tabletop');
    const whole = await call<SharedMemory>('POST', '/v1/memory/items', {
      text: 'Whole project',
      kind: 'fact',
      scope: 'project',
      projectId: projectA,
    });
    expect(whole.area).toBeNull();
    const refused = await t.request('POST', '/v1/memory/items', {
      body: { text: 'Mine', kind: 'fact', scope: 'person', area: 'plugins/tabletop' },
    });
    expect(refused.statusCode).toBe(400);
    const escaping = await t.request('POST', '/v1/memory/items', {
      body: { text: 'Out', kind: 'fact', scope: 'project', projectId: projectA, area: '../outside' },
    });
    expect(escaping.statusCode).toBe(400);
  });

  it("the app's memories (Settings › AI memory): every anchor for the local owner, filtered by where it applies", async () => {
    const save = (text: string, scope: 'person' | 'project' | 'organization') =>
      call<SharedMemory>('POST', '/v1/memory/items', {
        text,
        kind: 'fact',
        scope,
        ...(scope === 'project' ? { projectId: projectA } : {}),
      });
    const mine = await save('Okapi person note', 'person');
    const project = await save('Okapi project note', 'project');
    const app = await save('Okapi app-wide note', 'organization');
    const ids = async (query: string) =>
      (await call<SharedMemoryPage>('GET', `/v1/memory/items?q=okapi${query}`)).memories.map((m) => m.id).sort();
    expect(await ids('')).toEqual([mine.id, project.id, app.id].sort());
    expect(await ids('&anchorKind=project')).toEqual([project.id]);
    expect(await ids('&anchorKind=organization')).toEqual([app.id]);
    expect(await ids('&anchorKind=person')).toEqual([mine.id]);
    const page = await call<SharedMemoryPage>('GET', '/v1/memory/items?q=okapi&anchorKind=project');
    expect(page.counts.published).toBe(1);
    // The local owner may edit every note the view shows.
    const all = await call<SharedMemoryPage>('GET', '/v1/memory/items?q=okapi');
    expect(all.memories.every((m) => m.canEdit)).toBe(true);
  });

  it('recalls by meaning (vectors) and by words (BM25), only inside the visibility filter', async () => {
    const inA = await call<SharedMemory>('POST', '/v1/memory/items', {
      text: 'The sedan is parked in bay four',
      kind: 'fact',
      scope: 'project',
      projectId: projectA,
    });
    const inB = await call<SharedMemory>('POST', '/v1/memory/items', {
      text: 'The van is parked in bay nine',
      kind: 'fact',
      scope: 'project',
      projectId: projectB,
    });
    expect(await t.runJobs()).toBeGreaterThanOrEqual(2);
    const stored = await sql<{ id: string; n: number }>`select id, length(embedding) as n from memory_items
      where id in (${inA.id}, ${inB.id})`.execute(t.handle.db);
    expect(stored.rows.map((r) => r.n)).toEqual([768 * 4, 768 * 4]);

    const principal = await localPrincipal(t.handle.db, new Date());
    const deps = await engineFor(t.handle.db, LOCAL_ORG_ID, t.built.services, { embedder });
    // `limited`: only these projects (the one person manages everything, so unlimited they would see all).
    const recall = async (message: string, projects: readonly string[], anchors?: readonly Anchor[]) =>
      (
        await retrieve(deps, {
          caller: callerOf(principal, projects, { limited: true }),
          message,
          ...(anchors === undefined ? {} : { anchors }),
          recordUsage: false,
        })
      ).memories.map((m) => m.memory.id);

    // "automobile" shares no word with the note: only the vector finds it.
    expect(await recall('automobile', [projectA, projectB])).toContain(inA.id);
    // "bay nine" is found by its words; project A's note is not about nine.
    expect((await recall('nine', [projectA, projectB]))[0]).toBe(inB.id);
    // Visibility is the filter, before ranking: with only project A visible, B's note never comes back.
    expect(await recall('parked bay', [projectA])).not.toContain(inB.id);
    // A recall narrowed to project A's anchor holds A's note only.
    expect(await recall('parked bay', [projectA, projectB], [{ kind: 'project', id: projectA }])).toEqual([inA.id]);
    // The embedder down: words still find it (degraded, never broken).
    embedder.down = true;
    try {
      const down = await retrieve(deps, {
        caller: callerOf(principal, [projectA], { limited: true }),
        message: 'sedan',
        recordUsage: false,
      });
      expect(down.degraded).toBe('embedder-down');
      expect(down.memories.map((m) => m.memory.id)).toEqual([inA.id]);
    } finally {
      embedder.down = false;
    }
  });

  it('writes, lists and recalls a project document for that project only', async () => {
    await call('PUT', `/v1/code/projects/${projectA}/documents/brief`, {
      body: 'Alpha: the payments rewrite. Freeze on Fridays.',
      baseVersion: null,
    });
    await call('PUT', `/v1/code/projects/${projectB}/documents/brief`, {
      body: 'Beta: the search index. Freeze on Fridays too.',
      baseVersion: null,
    });
    const listed = await call<ProjectDocuments>('GET', `/v1/code/projects/${projectA}/documents`);
    expect(listed.documents.find((d) => d.kind === 'brief')?.excerpt).toContain('payments');

    const principal = await localPrincipal(t.handle.db, new Date());
    const service = new ProjectDocumentsService(documentsDb(t.handle.db), LOCAL_ORG_ID, () => new Date());
    const recall = await service.recall(callerOf(principal, [projectA, projectB], { limited: true }), {
      projectId: projectA,
      text: 'FREEZE',
    });
    expect(recall.documents.map((d) => d.projectId)).toEqual([projectA]);
    // A caller who reaches only project B never gets A's brief, even asking for it.
    const fenced = await service.recall(callerOf(principal, [projectB], { limited: true }), {
      projectId: projectA,
      text: 'freeze',
    });
    expect(fenced.documents).toEqual([]);
  });
});

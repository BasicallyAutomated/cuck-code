/**
 * The system-aware knowledge tools (design § 9; proof row "a Claude Code run's tool list contains the six tools";
 * mutant: put `knowledge-bases` in NOT_LENT). In local mode on SQLite: a fixture project indexed into the real tables
 * (server/test/knowledge-index-fixture.ts) and tagged by the real job, read through the real host access
 * (./access.ts: the person's tenant, the project's visibility):
 *
 *  - list_systems     the systems with their roots and entry points (the core sink everyone calls first);
 *  - find_definition      exact, prefix and fuzzy (trigram) matches; a system scope narrows; a miss says so in words;
 *  - symbol_neighbors what a function calls and what calls it, with confidences; containment; an ambiguous name asks;
 *  - what_touches     a system's importers by their home system; a file's systems with their evidence;
 *  - system_overview  roots, key signatures ranked, who reaches in;
 *  - focus            a session focused on an area searches that area's system unless `scope: 'project'`;
 *  - gates            no index is a gap, a project the person cannot see is refused, every answer in ONE envelope;
 *  - lent             a Claude Code run is lent all six (and none when the folder is not lent).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOOL_SETS, type AgentToolContext, type AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import { envelopeCount } from '@cuckcode/agent-runtime';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { writeFixtureIndex } from '../../../test/knowledge-index-fixture.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, localPrincipal } from '../../auth/local.ts';
import { lendable, NOT_LENT } from '../../sessions/engine-run-tools.ts';
import { HttpError } from '../../../core/errors.ts';
import { knowledgeDb } from '../repo.ts';
import { tagBase } from '../systems/jobs.ts';
import {
  createKnowledgeToolSet,
  knowledgeSearchAccess,
  SEARCH_KNOWLEDGE_BASES,
  type KnowledgeSearchAccess,
} from '../tool.ts';
import type {
  KnowledgeIndexSearchRequest,
  KnowledgeIndexSearchResult,
} from '../../../../src/api/contract/knowledge-index.ts';
import type { SearchProject } from './search-bridge.ts';
import { knowledgeIndexAccess } from './access.ts';

const FILES: Record<string, string> = {
  'apps/server/src/modules/launchsite/router.ts': [
    "import { stampCosts } from '../../core/services/CostTrackingService.ts';",
    "import { postInvoice } from '../buildbooks/service.ts';",
    "import { playMedia } from '../media/player.ts';",
    '/** Creates a project and charges its first costs. */',
    'export function createProject() {',
    '  stampCosts();',
    '  postInvoice();',
    '  playMedia();',
    '}',
  ].join('\n'),
  'apps/server/src/modules/launchsite/phase.ts': 'export function phase() {}\n',
  'apps/server/src/modules/launchsite/budget.ts': 'export function budget() {}\n',
  'apps/server/src/modules/buildbooks/service.ts':
    "import { stampCosts } from '../../core/services/CostTrackingService.ts';\nexport function postInvoice() {\n  stampCosts();\n}\n",
  'apps/server/src/modules/buildbooks/ledger.ts': 'export function ledger() {}\n',
  'apps/server/src/modules/buildbooks/ap.ts': 'export function ap() {}\n',
  'apps/server/src/modules/buildbooks/CLAUDE.md': '# Build Books — accounting\n\nInvoices, the ledger and payables.\n',
  'apps/server/src/modules/media/player.ts': 'export function playMedia() {}\n',
  'apps/server/src/modules/media/library.ts': 'export function library() {}\n',
  'apps/server/src/modules/media/channels.ts': 'export function channels() {}\n',
  'apps/server/src/core/services/CostTrackingService.ts':
    '/** The one sink. */\nexport class CostTrackingService {\n  stamp() {\n    return stampCosts();\n  }\n}\nexport function stampCosts() {}\n',
};

describe('the system-aware knowledge tools (local mode, real tables)', () => {
  let t: TestServer;
  let tools: readonly AnyAgentTool[];
  const projectId = randomUUID();
  const bareProjectId = randomUUID();
  const sessionId = randomUUID();
  const searchStub: KnowledgeSearchAccess = () =>
    Promise.resolve({ ok: true, searched: [], hits: [], truncated: false });

  const plantProject = async (id: string, name: string) => {
    const now = new Date();
    await t.handle.db
      .$extendTables<{ code_projects: Record<string, unknown> }>()
      .insertInto('code_projects')
      .values({
        id,
        scope: 'org',
        org_id: LOCAL_ORG_ID,
        owner_id: null,
        created_by: LOCAL_USER_ID,
        name,
        permission_mode: 'ask',
        settings: '{}',
        branch: null,
        created_at: now,
        updated_at: now,
      })
      .execute();
  };

  const run = async (name: string, input: unknown, project = projectId, session = 'no-session') => {
    const tool = tools.find((value) => value.name === name);
    if (tool === undefined) throw new Error(`no tool ${name}`);
    const parsed = await tool.input['~standard'].validate(input);
    if ('issues' in parsed && parsed.issues !== undefined) return { invalid: true } as const;
    const context = {
      session: { id: session, projectId: project },
      signal: new AbortController().signal,
    } as unknown as AgentToolContext;
    return (await tool.execute(context, parsed.value)) as
      | { ok: true; value: { count: number; truncated: boolean; result: string } }
      | { ok: false; reason: string; message: string };
  };
  const text = async (name: string, input: unknown, session?: string) => {
    const answer = await run(name, input, projectId, session);
    if (!('ok' in answer) || !answer.ok) throw new Error(`${name}: ${JSON.stringify(answer)}`);
    expect(envelopeCount(answer.value.result)).toBe(1);
    return answer.value.result;
  };

  beforeAll(async () => {
    t = await testServer();
    await plantProject(projectId, 'fixture');
    await plantProject(bareProjectId, 'not indexed');
    const baseId = await writeFixtureIndex(t.handle.db, {
      orgId: LOCAL_ORG_ID,
      projectId,
      name: 'fixture (project index)',
      files: FILES,
    });
    await tagBase(t.built.services, baseId, {
      readFile: (path) => Promise.resolve(FILES[path] ?? null),
      commits: () => Promise.resolve([]),
    });
    tools = createKnowledgeToolSet(
      searchStub,
      knowledgeIndexAccess(t.built.services, await localPrincipal(t.handle.db, new Date())),
    ).create({ ports: {} as never, jsonSchemaOf: () => ({}) });
  }, 60_000);
  afterAll(async () => {
    await t.close();
  });

  it('list_systems: keys, roots and entry points', async () => {
    const answer = await text('list_systems', {});
    expect(answer).toContain('launchsite — ');
    expect(answer).toContain('roots: apps/server/src/modules/launchsite');
    expect(answer).toMatch(
      /server — .*\n\s+roots: apps\/server\n\s+entry points: stampCosts \(apps\/server\/src\/core\/services\/CostTrackingService\.ts:7\)/,
    );
    expect(answer).toContain('Build Books');
    expect(await text('list_systems', { query: 'books' })).toMatch(/^[\s\S]*1 of 1 systems[\s\S]*buildbooks/);
  });

  it('find_definition: exact, prefix, fuzzy, scoped, and a miss in words', async () => {
    expect(await text('find_definition', { name: 'stampCosts' })).toContain(
      'function stampCosts — apps/server/src/core/services/CostTrackingService.ts:7-7',
    );
    expect(await text('find_definition', { name: 'CostTrackingService.stamp' })).toContain('(exact match)');
    expect(await text('find_definition', { name: 'stampCos' })).toContain('(prefix match)');
    expect(await text('find_definition', { name: 'Invoice' })).toMatch(/\(fuzzy match\):\n\s+function postInvoice/);
    expect(await text('find_definition', { name: 'createProject', systems: ['media'] })).toContain(
      'launchsite, ~buildbooks, ~media',
    );
    const miss = await text('find_definition', { name: 'ledger', systems: ['media'] });
    expect(miss).toContain('No symbol named `ledger` in that scope');
    expect(await text('find_definition', { name: 'ledger', systems: ['nonesuch'] })).toContain(
      '`nonesuch`: no such system',
    );
  });

  it('symbol_neighbors: calls out, callers in, containment, and an ambiguous name asks', async () => {
    const out = await text('symbol_neighbors', { symbol: 'createProject', direction: 'out' });
    expect(out).toContain(
      '→ calls function stampCosts — apps/server/src/core/services/CostTrackingService.ts:7 (0.95)',
    );
    expect(out).toContain('→ calls function postInvoice');
    expect(out).toContain('→ calls function playMedia');
    const callers = await text('symbol_neighbors', { symbol: 'stampCosts', direction: 'in' });
    expect(callers).toContain('← calls function createProject');
    expect(callers).toContain('← calls function postInvoice');
    expect(callers).toContain('← calls method CostTrackingService.stamp');
    expect(await text('symbol_neighbors', { symbol: 'CostTrackingService', edges: ['contains'] })).toContain(
      '→ contains method CostTrackingService.stamp',
    );
  });

  it('what_touches: a system by its importers’ systems, a file by its own systems', async () => {
    const system = await text('what_touches', { target: 'buildbooks' });
    expect(system).toMatch(
      /Reached INTO by[^\n]*\n\s+launchsite: 2 edges \(apps\/server\/src\/modules\/launchsite\/router\.ts\)/,
    );
    expect(system).toMatch(/It reaches OUT to:\n\s+server: \d+ edges/);
    const file = await text('what_touches', { target: 'apps/server/src/core/services/CostTrackingService.ts' });
    expect(file).toContain('home server (path-rule');
    expect(file).toContain(
      'touches launchsite (import-graph, 0.60: imported by apps/server/src/modules/launchsite/router.ts)',
    );
    expect(await text('what_touches', { target: 'nonesuch/file.ts' })).toContain(
      'is not a system, a file or a qualified symbol',
    );
  });

  it('system_overview: roots, its doc, key signatures, who reaches in', async () => {
    const answer = await text('system_overview', { system: 'build-books' });
    expect(answer).toContain('Roots: apps/server/src/modules/buildbooks');
    expect(answer).toContain('From apps/server/src/modules/buildbooks/CLAUDE.md:');
    expect(answer).toMatch(/Key symbols[^\n]*\n\s+function postInvoice\(\)/);
    // Two edges: the router imports the service and createProject calls postInvoice.
    expect(answer).toContain('Reached into by: launchsite (2)');
  });

  it('a session focused on an area searches its system unless the scope is the project', async () => {
    const db = knowledgeDb(t.handle.db);
    const areaId = randomUUID();
    await t.handle.db
      .$extendTables<{ code_project_areas: Record<string, unknown> }>()
      .insertInto('code_project_areas')
      .values({
        id: areaId,
        project_id: projectId,
        path: 'apps/server/src/modules/media',
        name: 'media',
        kind: 'other',
        status: 'confirmed',
        source: 'manual',
        promoted_project_id: null,
        created_at: new Date(),
      })
      .execute();
    await db.updateTable('knowledge_systems').set({ area_id: areaId }).where('key', '=', 'media').execute();
    const now = new Date();
    await t.handle.db
      .$extendTables<{ agent_sessions: Record<string, unknown> }>()
      .insertInto('agent_sessions')
      .values({
        id: sessionId,
        user_id: LOCAL_USER_ID,
        org_id: LOCAL_ORG_ID,
        project_id: projectId,
        profile: 'code',
        mode: 'ask',
        title: 'focus',
        parent_id: null,
        subagent: null,
        status: 'idle',
        ledger: '{}',
        task_id: null,
        area_id: areaId,
        created_at: now,
        updated_at: now,
      })
      .execute();
    const focused = await text('find_definition', { name: 'ledger' }, sessionId);
    expect(focused).toContain("scoped to this session's focus, system `media`");
    expect(focused).toContain('No symbol named `ledger`');
    expect(await text('find_definition', { name: 'ledger', scope: 'project' }, sessionId)).toContain('function ledger');
  });

  it('gates: no index is a gap in words, an unseen project is refused', async () => {
    expect(await run('list_systems', {}, bareProjectId)).toMatchObject({ ok: false, reason: 'gap' });
    expect(await run('find_definition', { name: 'x' }, randomUUID())).toMatchObject({ ok: false, reason: 'refused' });
  });

  it('lent: a Claude Code run gets all six; not lent at all once the folder is NOT_LENT (negative control)', () => {
    const names = lendable(tools, new Set()).map((tool) => tool.name);
    expect(names.sort()).toEqual(
      [
        SEARCH_KNOWLEDGE_BASES,
        'find_definition',
        'list_systems',
        'symbol_neighbors',
        'system_overview',
        'what_touches',
      ].sort(),
    );
    const table = NOT_LENT as Record<string, string>;
    table['knowledge-bases'] = 'mutant';
    try {
      expect(lendable(tools, new Set())).toEqual([]);
    } finally {
      Reflect.deleteProperty(table, 'knowledge-bases');
    }
  });

  it('one catalogue: the six names clash with no built-in tool (a session with both once failed to start)', () => {
    const set = createKnowledgeToolSet(
      () => Promise.resolve({ ok: true, searched: [], hits: [], truncated: false }),
      knowledgeIndexAccess(t.built.services, { userId: LOCAL_USER_ID, org: null } as never),
    );
    const context = { ports: {} as never, jsonSchemaOf: () => ({}) };
    // Every built-in folder that can be made without ports (the planning folder, whose `find_symbol` clashed, can).
    const builtIn = new Set<string>();
    const made: string[] = [];
    for (const folder of TOOL_SETS) {
      try {
        for (const tool of folder.create(context)) builtIn.add(tool.name);
        made.push(folder.folder);
      } catch {
        // a folder needing real ports
      }
    }
    expect(made).toContain('planning');
    const ours = set.create(context).map((tool) => tool.name);
    expect(ours.filter((name) => builtIn.has(name))).toEqual([]);
    // The planning folder's own repo-map lookup keeps its name; ours is find_definition.
    expect(builtIn.has('find_symbol')).toBe(true);
  });

  it('search_knowledge_bases reads the project search: pointer headers, the report in words, the focus, the fallback', async () => {
    const asked: { request: KnowledgeIndexSearchRequest; scopeNote: string | null }[] = [];
    const result: KnowledgeIndexSearchResult = {
      hits: [
        {
          chunkId: 'c1',
          base: 'fixture (project index)',
          path: 'apps/server/src/modules/launchsite/router.ts',
          document: null,
          startLine: 5,
          endLine: 9,
          symbol: { name: 'createProject', qualifiedName: 'createProject', kind: 'function' },
          headingPath: null,
          kind: 'code',
          systems: [
            { key: 'launchsite', role: 'home' },
            { key: 'buildbooks', role: 'touches' },
          ],
          snippet: 'export function createProject() {',
          score: 0.9,
          why: ['lexical#1', 'rerank 0.90'],
        },
      ],
      report: {
        searched: ['fixture (project index)'],
        scope: null,
        candidates: { lexical: 1, vector: 0, symbol: 1, path: 0 },
        reranked: false,
        rerankNote: 'no reranker configured',
        vectors: 'off',
        vectorsNote: 'no embedder',
        index: { headCommit: null, indexedAt: null, pendingFiles: 0, stale: false },
        truncated: false,
        ms: { lexical: 1, vector: 0, rerank: 0, total: 2 },
      },
    };
    const fake: SearchProject = (_services, _principal, _project, request, options) => {
      asked.push({ request, scopeNote: options.scopeNote ?? null });
      return Promise.resolve(result);
    };
    const principal = await localPrincipal(t.handle.db, new Date());
    const access = knowledgeSearchAccess(
      t.built.services,
      principal,
      () => null,
      () => Promise.resolve(fake),
    );
    const search = createKnowledgeToolSet(access).create({ ports: {} as never, jsonSchemaOf: () => ({}) })[0];
    if (search === undefined) throw new Error('no search tool');
    const call = async (input: unknown, session: string) => {
      const parsed = await search.input['~standard'].validate(input);
      if ('issues' in parsed && parsed.issues !== undefined) throw new Error('invalid');
      const context = {
        session: { id: session, projectId },
        signal: new AbortController().signal,
      } as unknown as AgentToolContext;
      return (await search.execute(context, parsed.value)) as { ok: true; value: { passages: string; notes?: string } };
    };
    const plain = await call({ query: 'create a project' }, 'no-session');
    expect(plain.value.passages).toContain(
      '[apps/server/src/modules/launchsite/router.ts:5-9 · function createProject · launchsite, ~buildbooks]',
    );
    expect(plain.value.notes).toContain('not reranked: no reranker configured');
    expect(plain.value.notes).toContain('meaning search off: no embedder');
    expect(asked.at(-1)?.request.systems).toBeUndefined();
    // The session focused on the media area (set up above): its system is the default scope, said in the note.
    await call({ query: 'create a project' }, sessionId);
    expect(asked.at(-1)).toMatchObject({ request: { systems: ['media'] } });
    expect(asked.at(-1)?.scopeNote).toContain('system `media`');
    await call({ query: 'create a project', scope: 'project' }, sessionId);
    expect(asked.at(-1)?.request.systems).toBeUndefined();
    await call({ query: 'x', systems: ['buildbooks'], match: 'all' }, sessionId);
    expect(asked.at(-1)?.request).toMatchObject({ systems: ['buildbooks'], match: 'all' });
    // No index here (`not_found` / `unavailable`) falls back to the linked bases: none linked is the old gap.
    const noIndex = knowledgeSearchAccess(
      t.built.services,
      principal,
      () => null,
      () => Promise.resolve(() => Promise.reject(new HttpError('unavailable', 'switched off'))),
    );
    expect(await noIndex({ projectId, query: 'x', limit: 4, signal: new AbortController().signal })).toMatchObject({
      ok: false,
      reason: 'gap',
      message: expect.stringContaining('no knowledge base is linked') as unknown,
    });
    // Any other failure is said, never a silent "nothing matched" (it read as "the code was searched").
    const broken = knowledgeSearchAccess(
      t.built.services,
      principal,
      () => null,
      () => Promise.resolve(() => Promise.reject(new Error('disk I/O error'))),
    );
    expect(await broken({ projectId, query: 'x', limit: 4, signal: new AbortController().signal })).toMatchObject({
      ok: false,
      reason: 'gap',
      message: expect.stringContaining('the project index could not be searched (disk I/O error)') as unknown,
    });
  });
});

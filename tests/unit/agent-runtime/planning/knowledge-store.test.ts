/**
 * The project's knowledge as files (A2.26–A2.28): `/init`'s review applied (accept, edit, drop) without ever writing
 * over an instruction file, a file `/init` did not write or a person's edit; invariants and tripwires accepted or
 * rejected; the harness reading only accepted ones; the stale-brief check; plan files round-tripping every version.
 */
import { FIXTURE_FOLDER } from '../../../fixtures/brands/project-folder.ts';
import { describe, expect, it } from 'vitest';
import {
  commentOnPlan,
  editPlan,
  filePlanStore,
  knowledgeFiles,
  knowledgeStore,
  memoryFiles,
  moduleSnapshots,
  newPlan,
  parsePlanFile,
  planFileText,
  planPath,
  staleModules,
  withCritique,
  type InitItem,
  type PlanDocument,
  type RepoIndex,
} from '@cuckcode/agent-runtime';

const signal = new AbortController().signal;
const {
  invariants: INVARIANTS_FILE,
  tripwires: TRIPWIRES_FILE,
  manifest: MANIFEST_FILE,
} = knowledgeFiles(FIXTURE_FOLDER);
const ids = () => {
  let n = 0;
  return () => `n${String((n += 1))}`;
};

const doc = (path: string, content: string, action: InitItem['action'] = 'create'): InitItem => ({
  id: `init:brief:${path}`,
  kind: 'brief',
  title: path,
  path,
  content,
  action,
  invariant: null,
  tripwire: null,
});

const INVARIANT: InitItem = {
  id: 'init:invariant:generated',
  kind: 'invariant',
  title: 'Generated files',
  path: null,
  content: null,
  action: 'create',
  invariant: {
    title: 'Generated files',
    why: 'regenerate',
    rule: { kind: 'forbid_path', pathGlob: '**/*.generated.*' },
    severity: 'error',
    origin: 'init',
    status: 'proposed',
  },
  tripwire: null,
};

const TRIPWIRE: InitItem = {
  id: 'init:tripwire:server/db/CLAUDE.md',
  kind: 'tripwire',
  title: 'Surface server/db/CLAUDE.md',
  path: null,
  content: null,
  action: 'create',
  invariant: null,
  tripwire: { trigger: { pathGlob: 'server/db/**' }, memoryText: 'every write goes through DbService' },
};

describe('applying /init', () => {
  it('writes what was accepted or edited, drops the rest, and records invariants and tripwires as accepted', async () => {
    const files = memoryFiles();
    const store = knowledgeStore(files, FIXTURE_FOLDER);
    const report = await store.applyInit(
      {
        projectId: 'p',
        items: [
          doc(`${FIXTURE_FOLDER}/knowledge/brief.md`, 'brief'),
          doc(`${FIXTURE_FOLDER}/knowledge/glossary.md`, 'gloss'),
          INVARIANT,
          TRIPWIRE,
        ],
        decisions: [
          { itemId: `init:brief:${FIXTURE_FOLDER}/knowledge/brief.md`, decision: 'edit', content: 'my brief' },
          { itemId: `init:brief:${FIXTURE_FOLDER}/knowledge/glossary.md`, decision: 'drop' },
          { itemId: INVARIANT.id, decision: 'accept' },
          { itemId: TRIPWIRE.id, decision: 'accept' },
        ],
        modules: {},
        newId: ids(),
        now: 5,
      },
      signal,
    );
    expect(report.written).toEqual([`${FIXTURE_FOLDER}/knowledge/brief.md`]);
    expect(files.files.get(`${FIXTURE_FOLDER}/knowledge/brief.md`)).toBe('my brief');
    expect(files.files.has(`${FIXTURE_FOLDER}/knowledge/glossary.md`)).toBe(false);
    expect((await store.invariants('p', signal)).map((item) => item.status)).toEqual(['accepted']);
    const wires = await store.activeTripwires('p', signal);
    expect(wires).toHaveLength(1);
    const [wire] = wires;
    if (wire === undefined) throw new Error('no tripwire');
    const text = await store.harnessOf().tripwireText?.(wire, { projectId: 'p' } as never, signal);
    expect(text).toBe('every write goes through DbService');
    const manifest = JSON.parse(files.files.get(MANIFEST_FILE) ?? '{}') as { readonly files?: unknown };
    expect(manifest.files).toHaveProperty([`${FIXTURE_FOLDER}/knowledge/brief.md`]);
  });

  it('never writes over an instruction file, a file /init did not write, or a person edit', async () => {
    const files = memoryFiles({ 'CLAUDE.md': 'mine', 'docs/notes.md': 'mine too' });
    const store = knowledgeStore(files, FIXTURE_FOLDER);
    const first = await store.applyInit(
      {
        projectId: 'p',
        items: [
          doc('CLAUDE.md', 'theirs'),
          doc('docs/notes.md', 'theirs'),
          doc(`${FIXTURE_FOLDER}/knowledge/brief.md`, 'v1'),
        ],
        decisions: ['CLAUDE.md', 'docs/notes.md', `${FIXTURE_FOLDER}/knowledge/brief.md`].map((path) => ({
          itemId: `init:brief:${path}`,
          decision: 'accept' as const,
        })),
        modules: {},
        newId: ids(),
        now: 1,
      },
      signal,
    );
    expect(files.files.get('CLAUDE.md')).toBe('mine');
    expect(files.files.get('docs/notes.md')).toBe('mine too');
    expect(first.skipped.map((item) => item.itemId)).toEqual(['init:brief:CLAUDE.md', 'init:brief:docs/notes.md']);
    // The person edits the brief; a refresh's plain update is then kept back, and only an edit of it applies.
    await files.write(`${FIXTURE_FOLDER}/knowledge/brief.md`, 'edited by me', signal);
    const update = await store.applyInit(
      {
        projectId: 'p',
        items: [doc(`${FIXTURE_FOLDER}/knowledge/brief.md`, 'v2', 'update')],
        decisions: [{ itemId: `init:brief:${FIXTURE_FOLDER}/knowledge/brief.md`, decision: 'accept' }],
        modules: {},
        newId: ids(),
        now: 2,
      },
      signal,
    );
    expect(update.written).toEqual([]);
    expect(files.files.get(`${FIXTURE_FOLDER}/knowledge/brief.md`)).toBe('edited by me');
    // Negative control: an unedited file /init wrote IS updated.
    await files.write(`${FIXTURE_FOLDER}/knowledge/brief.md`, 'v1', signal);
    const clean = await store.applyInit(
      {
        projectId: 'p',
        items: [doc(`${FIXTURE_FOLDER}/knowledge/brief.md`, 'v2', 'update')],
        decisions: [{ itemId: `init:brief:${FIXTURE_FOLDER}/knowledge/brief.md`, decision: 'accept' }],
        modules: {},
        newId: ids(),
        now: 3,
      },
      signal,
    );
    expect(clean.written).toEqual([`${FIXTURE_FOLDER}/knowledge/brief.md`]);
  });

  it('accepts a proposed invariant or tripwire, and rejects (removes) one', async () => {
    const files = memoryFiles({
      [INVARIANTS_FILE]: JSON.stringify([
        {
          id: 'i1',
          title: 't',
          why: 'w',
          rule: { kind: 'forbid_path', pathGlob: 'gen/**' },
          severity: 'error',
          origin: 'init',
          status: 'proposed',
          createdAt: 0,
        },
      ]),
      [TRIPWIRES_FILE]: JSON.stringify([
        {
          id: 't1',
          trigger: { toolName: 'git.commit' },
          memoryId: 'project:x',
          createdAt: 0,
          title: 't',
          status: 'proposed',
          text: 'x',
        },
      ]),
    });
    const store = knowledgeStore(files, FIXTURE_FOLDER);
    expect(await store.harnessOf().invariants?.('p', signal)).toMatchObject([{ status: 'proposed' }]);
    expect(await store.activeTripwires('p', signal)).toEqual([]);
    expect(await store.decide({ kind: 'invariant', id: 'i1', decision: 'accept' }, 'p', signal)).toBe(true);
    expect(await store.decide({ kind: 'tripwire', id: 't1', decision: 'accept' }, 'p', signal)).toBe(true);
    expect((await store.invariants('p', signal))[0]?.status).toBe('accepted');
    expect(await store.activeTripwires('p', signal)).toHaveLength(1);
    expect(await store.decide({ kind: 'tripwire', id: 't1', decision: 'reject' }, 'p', signal)).toBe(true);
    expect(await store.tripwires('p', signal)).toEqual([]);
    expect(await store.decide({ kind: 'invariant', id: 'nope', decision: 'accept' }, 'p', signal)).toBe(false);
  });
});

describe('the stale-brief check', () => {
  const index = (files: Record<string, number>): RepoIndex => ({
    builtAt: 0,
    modules: [],
    edges: [],
    files: Object.entries(files).map(([path, size]) => ({
      path,
      size,
      mtimeMs: 0,
      module: path.split('/')[0] ?? '.',
      language: null,
      symbols: [],
      imports: [],
    })),
  });
  const base = { 'a/1.ts': 1, 'a/2.ts': 2, 'a/3.ts': 3, 'a/4.ts': 4, 'a/5.ts': 5, 'b/1.ts': 1 };

  it('marks a module stale when a third of its files changed, and not for one edit', () => {
    const before = moduleSnapshots(index(base));
    expect(staleModules(before, moduleSnapshots(index({ ...base, 'a/1.ts': 9 })))).toEqual([]);
    const after = moduleSnapshots(index({ ...base, 'a/1.ts': 9, 'a/2.ts': 9, 'a/6.ts': 1 }));
    expect(staleModules(before, after)).toEqual([{ module: 'a', changed: 3, total: 6 }]);
  });
});

describe('plan files', () => {
  const DOC: PlanDocument = {
    title: 'T --> <!-- cuck-plan',
    context: 'c',
    decisions: [],
    steps: [
      {
        id: 's1',
        title: 'one',
        files: [{ path: 'a.ts', isNew: false }],
        reuses: [],
        check: 'test',
        laneId: null,
        estimate: null,
      },
    ],
    lanes: [],
    risks: [],
    assumptions: [],
    knownUnknowns: [],
  };

  it('keeps every version, survives text that looks like its own markers, and reads back the newest', async () => {
    const files = memoryFiles({ 'a.ts': '' });
    const store = filePlanStore(files, FIXTURE_FOLDER);
    const first = withCritique(
      newPlan({ id: 'pl1', projectId: 'p', sessionId: 's', document: DOC, now: 1 }),
      { ok: true, problems: [] },
      1,
    );
    await store.save(first);
    const text = files.files.get(planPath(FIXTURE_FOLDER, 'pl1')) ?? '';
    expect(parsePlanFile(text)).toHaveLength(1);
    expect(parsePlanFile(planFileText([first, { ...first, version: 2 }]))).toHaveLength(2);
    const commented = await commentOnPlan(store, 's', { id: 'c1', section: 's1', text: 'use the cache', by: 'u1' }, 2);
    expect(commented.ok).toBe(true);
    expect((await store.current('s'))?.comments?.[0]?.text).toBe('use the cache');
    expect(files.files.get(planPath(FIXTURE_FOLDER, 'pl1'))).toContain('on s1: use the cache');
    expect((await commentOnPlan(store, 's', { id: 'c2', section: 'nowhere', text: 'x', by: 'u1' }, 3)).ok).toBe(false);
    const edited = await editPlan({
      store,
      probe: { exists: (path) => Promise.resolve(files.files.has(path)) },
      forbidden: [],
      projectId: 'p',
      sessionId: 's',
      document: { ...DOC, title: 'Edited' },
      now: 4,
      signal,
    });
    expect(edited.ok && edited.plan.version).toBe(2);
    expect(edited.ok && edited.plan.status).toBe('critiqued');
    expect(await store.history('s')).toHaveLength(2);
  });
});

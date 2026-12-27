/**
 * Areas in retrieval and in the fixed block (packages/memory/src/areas.ts; DESIGN § Shared memory › Areas): the
 * per-note verdict (a sibling area's note is left out, the session's own area and touched folders rank up, area-null
 * and other anchors are untouched), the per-(project, area) profile, the evidence rule for learned notes, and the
 * `remember` tool's default area.
 */
import { describe, expect, it } from 'vitest';
import {
  areaFromEvidence,
  areaVerdict,
  createMemory,
  createMemoryTools,
  fixedBlock,
  pinnedNotes,
  profileAnchorFor,
  refreshProfile,
  retrieve,
  siblingAreas,
  type Anchor,
  type AreaScope,
  type MemoryDraft,
} from '@cuckcode/memory';
import { caller, engine } from './helpers.ts';

const alice = caller('alice', { projectIds: ['p1'] });
const actor = { kind: 'person', personId: 'alice' } as const;
const project: Anchor = { kind: 'project', id: 'p1' };

const tabletopScope: AreaScope = {
  projectId: 'p1',
  area: 'plugins/tabletop',
  near: ['plugins/tabletop'],
  siblings: ['apps/server'],
};

function draft(text: string, area: string | null, extra: Partial<MemoryDraft> = {}): MemoryDraft {
  return {
    anchor: project,
    kind: 'fact',
    categoryId: null,
    text,
    area,
    provenance: { personId: 'alice', sourceId: null, sourceKind: 'person', confidence: 1 },
    toolName: null,
    ...extra,
  };
}

const note = (area: string | null, anchor: Anchor = project) => ({ anchor, area });

describe('area verdicts', () => {
  it('leaves a sibling area out, ranks the own area and touched folders up, and keeps the rest', () => {
    expect(areaVerdict(note('apps/server'), tabletopScope)).toBe('exclude');
    expect(areaVerdict(note('apps/server/src'), tabletopScope)).toBe('exclude');
    expect(areaVerdict(note('plugins/tabletop'), tabletopScope)).toBe('near');
    expect(areaVerdict(note('plugins/tabletop/web'), tabletopScope)).toBe('near');
    expect(areaVerdict(note(null), tabletopScope)).toBe('neutral');
    expect(areaVerdict(note('docs'), tabletopScope)).toBe('neutral');
    // A touched folder ranks up the area that holds it, even outside the session's own area.
    expect(areaVerdict(note('docs'), { ...tabletopScope, near: ['docs/guide.md'] })).toBe('near');
    // Another project's note, or any other anchor, is never judged by this project's areas.
    expect(areaVerdict(note('apps/server', { kind: 'project', id: 'p2' }), tabletopScope)).toBe('neutral');
    expect(areaVerdict(note(null, { kind: 'person', id: 'alice' }), tabletopScope)).toBe('neutral');
    expect(areaVerdict(note('apps/server'), undefined)).toBe('neutral');
  });

  it('names siblings only for a session with an area, and promoted areas always', () => {
    const areas = [
      { path: 'apps/server', promoted: false },
      { path: 'plugins/tabletop', promoted: false },
      { path: 'plugins/snake', promoted: true },
    ];
    expect(siblingAreas(areas, 'plugins/tabletop')).toEqual(['apps/server', 'plugins/snake']);
    expect(siblingAreas(areas, null)).toEqual(['plugins/snake']);
    // `plugins/tab` does not hold `plugins/table`: segments, not prefixes.
    expect(areaVerdict(note('plugins/table'), { ...tabletopScope, area: 'plugins/tab', siblings: [] })).toBe('neutral');
  });

  it('takes a learned note to the one area its evidence touched, else the session area', () => {
    const areaOf = (path: string) =>
      path.startsWith('plugins/tabletop/')
        ? 'plugins/tabletop'
        : path.startsWith('apps/server/')
          ? 'apps/server'
          : null;
    expect(areaFromEvidence(['plugins/tabletop/a.ts', 'README.md'], null, areaOf)).toBe('plugins/tabletop');
    expect(areaFromEvidence(['README.md'], 'apps/server', areaOf)).toBe('apps/server');
    expect(areaFromEvidence(['plugins/tabletop/a.ts', 'apps/server/b.ts'], null, areaOf)).toBeNull();
    expect(areaFromEvidence(['plugins/tabletop/a.ts', 'apps/server/b.ts'], 'apps/server', areaOf)).toBe('apps/server');
  });
});

describe('retrieval and the fixed block by area', () => {
  async function seeded() {
    const f = engine();
    const make = (text: string, area: string | null, extra: Partial<MemoryDraft> = {}) =>
      createMemory(f.deps.host, alice, draft(text, area, extra), actor);
    const tabletop = await make('Dice rolls in tabletop use the seeded RNG', 'plugins/tabletop');
    const server = await make('Dice endpoint on the server batches rolls', 'apps/server', { pinned: true });
    const whole = await make('Every dice change needs a changelog line', null);
    return { f, tabletop, server, whole };
  }

  it('drops a sibling area note from the turn and ranks the own area first', async () => {
    const { f, tabletop, server, whole } = await seeded();
    const scoped = await retrieve(f.deps, {
      caller: alice,
      message: 'dice',
      anchors: [project],
      areaScope: tabletopScope,
      recordUsage: false,
    });
    const ids = scoped.memories.map((m) => m.memory.id);
    expect(ids).toContain(whole.id);
    expect(ids).not.toContain(server.id);
    expect(ids[0]).toBe(tabletop.id);
    // No scope: the whole pool, as before areas.
    const all = await retrieve(f.deps, { caller: alice, message: 'dice', anchors: [project], recordUsage: false });
    expect(all.memories.map((m) => m.memory.id)).toContain(server.id);
  });

  it('keeps a sibling area pin out, and writes one profile per (project, area)', async () => {
    const { f } = await seeded();
    expect((await pinnedNotes(f.deps, alice, [project], undefined, tabletopScope)).included).toEqual([]);
    expect((await pinnedNotes(f.deps, alice, [project])).included).toHaveLength(1);

    await refreshProfile(f.deps, project);
    await refreshProfile(f.deps, project, 'plugins/tabletop');
    const root = await f.store.getProfile(project);
    const area = await f.store.getProfile(profileAnchorFor(project, 'plugins/tabletop'));
    expect(root?.text).toContain('changelog line');
    expect(root?.text).not.toContain('seeded RNG');
    expect(area?.text).toContain('seeded RNG');
    expect(area?.text).toContain('changelog line');
    expect(area?.text).not.toContain('batches rolls');

    const block = await fixedBlock(f.deps, {
      person: null,
      project,
      organization: null,
      projectArea: 'plugins/tabletop',
    });
    expect(block).toContain('seeded RNG');
    // An area whose profile is not written yet falls back to the whole project's.
    const fallback = await fixedBlock(f.deps, { person: null, project, organization: null, projectArea: 'apps/web' });
    expect(fallback).toContain('changelog line');
    expect(fallback).not.toContain('seeded RNG');
  });

  it('remember saves to the session area by default, to a named area, or to the whole project', async () => {
    const f = engine();
    const remember = createMemoryTools(f.deps).find((tool) => tool.name === 'remember');
    if (remember === undefined) throw new Error('no remember tool');
    const areaOf = async (input: Record<string, unknown>) => {
      const answer = await remember.execute(
        {
          caller: alice,
          sourceId: null,
          signal: new AbortController().signal,
          projectId: 'p1',
          area: 'plugins/tabletop',
        },
        { text: 'A note', kind: 'fact', scope: 'project', projectId: 'p1', ...input },
      );
      return answer.ok ? (answer.value as { area: string | null }).area : answer;
    };
    expect(await areaOf({ text: 'Default area' })).toBe('plugins/tabletop');
    expect(await areaOf({ text: 'Named area', area: 'apps/server' })).toBe('apps/server');
    expect(await areaOf({ text: 'Whole project', area: null })).toBeNull();
    // The schema refuses an area on a note that is not a project's.
    const checked = await remember.input['~standard'].validate({ text: 'x', scope: 'person', area: 'apps/server' });
    expect('issues' in checked && checked.issues !== undefined).toBe(true);
  });

  it('a project note with no projectId is the session’s own project; a refusal says what to pass', async () => {
    const f = engine();
    const remember = createMemoryTools(f.deps).find((tool) => tool.name === 'remember');
    if (remember === undefined) throw new Error('no remember tool');
    const save = (sessionProject: string | null, input: Record<string, unknown>) =>
      remember.execute(
        { caller: alice, sourceId: null, signal: new AbortController().signal, projectId: sessionProject },
        { text: 'Keep the centripetal spline', kind: 'fact', scope: 'project', ...input },
      );
    // 2026-11-26: the model left projectId out inside a project's session and was refused.
    const saved = await save('p1', {});
    expect(saved.ok).toBe(true);
    // No session project and none named: refused, naming the way out.
    const none = await save(null, {});
    expect(none.ok).toBe(false);
    expect(none.ok ? '' : none.message).toContain('"projectId"');
    // A project the user is not in: refused by name, never saved to it.
    const foreign = await save('p1', { projectId: 'p9' });
    expect(foreign.ok).toBe(false);
    expect(foreign.ok ? '' : foreign.message).toContain('p9');
  });
});

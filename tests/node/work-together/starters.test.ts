/**
 * A5.8 proofs: a starter creates a project with its files and instructions; the gallery lists starters by organisation
 * and level. NEGATIVE CONTROL: a gallery mutated to show every organisation's starters is caught.
 */
import { describe, expect, it } from 'vitest';
import { galleryOf, safeRelativePath, visibleTo } from '../../../server/features/starters/rules.ts';
import {
  createFromStarter,
  memoryStarterStore,
  publishStarter,
  type StarterProjectsPort,
} from '../../../server/features/starters/service.ts';
import type { Starter } from '../../../server/features/starters/types.ts';
import { loadMutant } from './support.ts';

const starter = (over: Partial<Starter> & Pick<Starter, 'id' | 'level'>): Starter => ({
  kind: 'project',
  orgId: null,
  ownerUserId: null,
  title: over.id,
  description: '',
  instructions: '',
  files: [],
  tags: [],
  ...over,
});

const all: readonly Starter[] = [
  starter({
    id: 'Web app',
    level: 'hub',
    tags: ['web'],
    instructions: 'Use React.',
    files: [{ path: 'src/main.ts', content: 'main' }],
  }),
  starter({ id: 'Game server', level: 'hub', tags: ['game'] }),
  starter({ id: 'Acme API', level: 'org', orgId: 'acme' }),
  starter({ id: 'Globex API', level: 'org', orgId: 'globex' }),
  starter({ id: 'My scratch', level: 'personal', ownerUserId: 'ann' }),
  starter({ id: 'Bo scratch', level: 'personal', ownerUserId: 'bo' }),
  starter({ id: 'Nightly', level: 'hub', kind: 'automation' }),
];
const ann = { userId: 'ann', orgId: 'acme' };

describe('the gallery (A5.8)', () => {
  it('lists hub, own-organisation and own personal starters, the nearest level first', () => {
    expect(galleryOf(all, ann).map((s) => [s.level, s.id])).toEqual([
      ['personal', 'My scratch'],
      ['org', 'Acme API'],
      ['hub', 'Game server'],
      ['hub', 'Nightly'],
      ['hub', 'Web app'],
    ]);
  });

  it('filters by level, kind and search', () => {
    expect(galleryOf(all, ann, { level: 'org' }).map((s) => s.id)).toEqual(['Acme API']);
    expect(galleryOf(all, ann, { kind: 'automation' }).map((s) => s.id)).toEqual(['Nightly']);
    expect(galleryOf(all, ann, { search: 'GAME' }).map((s) => s.id)).toEqual(['Game server']);
    expect(galleryOf(all, { userId: 'zed', orgId: null }).map((s) => s.level)).toEqual(['hub', 'hub', 'hub']);
  });

  it("NEGATIVE CONTROL: a gallery that ignores the organisation shows Globex's starter, and is caught", async () => {
    const mutant = await loadMutant<{ visibleTo: typeof visibleTo }>(
      'starters',
      'rules.ts',
      'return starter.orgId !== null && starter.orgId === viewer.orgId;',
      'return true;',
    );
    const globex = all.find((s) => s.id === 'Globex API');
    if (globex === undefined) throw new Error('fixture');
    expect(visibleTo(globex, ann)).toBe(false);
    expect(mutant.visibleTo(globex, ann)).toBe(true);
  });
});

function projects() {
  const files = new Map<string, string>();
  const made: { name: string; orgId: string | null }[] = [];
  const port: StarterProjectsPort = {
    createProject: (input) => {
      made.push({ name: input.name, orgId: input.orgId });
      return Promise.resolve({ id: `proj-${String(made.length)}` });
    },
    writeFile: (projectId, path, content) => Promise.resolve(void files.set(`${projectId}:${path}`, content)),
  };
  return { port, files, made };
}

describe('creating a project from a starter (A5.8)', () => {
  it('creates the project with its files and its instructions file', async () => {
    const store = memoryStarterStore();
    for (const s of all) await store.put(s);
    const { port, files, made } = projects();
    const result = await createFromStarter(store, port, ann, 'Web app', 'Shop');
    expect(result).toEqual({ ok: true, projectId: 'proj-1', files: ['src/main.ts', 'AGENTS.md'] });
    expect(made).toEqual([{ name: 'Shop', orgId: 'acme' }]);
    expect(files.get('proj-1:src/main.ts')).toBe('main');
    expect(files.get('proj-1:AGENTS.md')).toBe('Use React.');
  });

  it("refuses another organisation's or person's starter as if it did not exist, and a non-project one", async () => {
    const store = memoryStarterStore();
    for (const s of all) await store.put(s);
    const { port, made } = projects();
    expect(await createFromStarter(store, port, ann, 'Globex API', 'x')).toEqual({ ok: false, reason: 'no_starter' });
    expect(await createFromStarter(store, port, ann, 'Bo scratch', 'x')).toEqual({ ok: false, reason: 'no_starter' });
    expect(await createFromStarter(store, port, ann, 'Nightly', 'x')).toEqual({ ok: false, reason: 'not_a_project' });
    expect(made).toEqual([]);
  });

  it('publishes only valid starters, and only where the person may', async () => {
    const store = memoryStarterStore();
    const yes = () => Promise.resolve(true);
    const no = () => Promise.resolve(false);
    const ok = starter({ id: 'a', level: 'personal', ownerUserId: 'ann', files: [{ path: 'a/b.txt', content: '' }] });
    expect(await publishStarter(store, yes, ann, ok)).toEqual({ ok: true });
    expect(await publishStarter(store, no, ann, { ...ok, id: 'b' })).toEqual({ ok: false, reason: 'forbidden' });
    expect(await publishStarter(store, yes, ann, { ...ok, id: 'c', ownerUserId: 'bo' })).toEqual({
      ok: false,
      reason: 'forbidden',
    });
    expect(await publishStarter(store, yes, ann, starter({ id: 'd', level: 'org', orgId: 'globex' }))).toEqual({
      ok: false,
      reason: 'forbidden',
    });
    const bad = await publishStarter(store, yes, ann, {
      ...ok,
      id: 'e',
      files: [
        { path: '../x', content: '' },
        { path: '/etc/passwd', content: '' },
      ],
    });
    expect(bad).toEqual({ ok: false, reason: 'invalid', problems: ['bad_path'] });
    expect((await store.all()).map((s) => s.id)).toEqual(['a']);
  });

  it('accepts only paths inside the project', () => {
    expect(['a', 'a/b.ts', '.github/ci.yml'].every(safeRelativePath)).toBe(true);
    expect(['', '/a', '../a', 'a/../b', 'a//b', 'a\\b', 'C:/x', '.git/config', 'a/./b'].some(safeRelativePath)).toBe(
      false,
    );
  });
});

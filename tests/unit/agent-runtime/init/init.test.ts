/**
 * A2.26: `/init` on a fixture repo writes the brief, module map, glossary and proven commands, keeps an existing
 * CLAUDE.md byte-identical, never reads a secret, and `--refresh` proposes only the differences.
 */
import { FIXTURE_FOLDER } from '../../../fixtures/brands/project-folder.ts';
import {
  definitionOfDone,
  planInit,
  type CommandCandidate,
  type CommandRunner,
  type InitItem,
  type InitProposal,
} from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import { FIXTURE_FILES, SIGNAL, fixtureSource } from '../repo-map/fixture.ts';

const runs: string[] = [];
/** Test and lint pass; the build fails; nothing else is asked. */
const runner: CommandRunner = {
  run(candidate: CommandCandidate) {
    runs.push(candidate.command);
    const ok = candidate.purpose !== 'build';
    return Promise.resolve({ exitCode: ok ? 0 : 2, timedOut: false, durationMs: 5 });
  },
};

const input = (
  files: Record<string, string> = { ...FIXTURE_FILES },
  over: Partial<Parameters<typeof planInit>[0]> = {},
) => ({
  source: fixtureSource(files),
  runner,
  depth: 'standard' as const,
  projectName: 'fixture',
  dataFolder: FIXTURE_FOLDER,
  now: 1,
  ...over,
});

/** What a host does with accepted items: write the files (never an instruction file). */
function apply(files: Record<string, string>, items: readonly InitItem[]): Record<string, string> {
  const next = { ...files };
  for (const item of items)
    if (item.path !== null && item.content !== null && item.action !== 'conflict') next[item.path] = item.content;
  return next;
}

const find = (proposal: InitProposal, kind: InitItem['kind']) => proposal.items.find((item) => item.kind === kind);

describe('what /init proposes', () => {
  it('a brief, a module map, a glossary, commands and an onboarding page, each its own item', async () => {
    const proposal = await planInit(input(), SIGNAL);
    expect(proposal.items.filter((item) => item.path !== null).map((item) => item.path)).toEqual(
      expect.arrayContaining([
        `${FIXTURE_FOLDER}/knowledge/brief.md`,
        `${FIXTURE_FOLDER}/knowledge/module-map.md`,
        `${FIXTURE_FOLDER}/knowledge/glossary.md`,
        `${FIXTURE_FOLDER}/knowledge/commands.md`,
        `${FIXTURE_FOLDER}/knowledge/onboarding.md`,
      ]),
    );
    expect(find(proposal, 'module_map')?.content).toContain('packages/core (@fx/core)');
    expect(find(proposal, 'module_map')?.content).toContain('apps/web/src/main.ts:1');
    expect(find(proposal, 'glossary')?.content).toContain('`Ledger` (class)');
    expect(find(proposal, 'brief')?.content).toContain('ts (');
  });

  it('proves commands by running them: only exit 0 is in the definition of done, the failing build is listed unproven, a dev server is not run', async () => {
    runs.length = 0;
    const proposal = await planInit(input(), SIGNAL);
    const byCommand = new Map(proposal.commands.map((c) => [c.command, c]));
    expect(byCommand.get('pnpm run test')).toMatchObject({ proven: true });
    expect(byCommand.get('pnpm run build')).toMatchObject({ proven: false, note: 'exited 2' });
    expect(byCommand.get('pnpm run dev')).toMatchObject({ proven: false });
    expect(runs).not.toContain('pnpm run dev');
    expect(definitionOfDone(proposal.commands)).toEqual(expect.arrayContaining(['pnpm run test', 'pnpm run lint']));
    expect(definitionOfDone(proposal.commands)).not.toContain('pnpm run build');
    expect(find(proposal, 'commands')?.content).toContain('not proven: exited 2');
  });

  it('with no sandbox nothing is proven and the page says so', async () => {
    const proposal = await planInit(input({ ...FIXTURE_FILES }, { runner: null }), SIGNAL);
    expect(proposal.commands.every((c) => !c.proven)).toBe(true);
    expect(find(proposal, 'brief')?.content).toContain('no command was proven yet');
  });

  it('quick depth is the inventory and the brief only', async () => {
    const proposal = await planInit(input({ ...FIXTURE_FILES }, { depth: 'quick' }), SIGNAL);
    expect(proposal.items.map((item) => item.kind)).toEqual(['brief']);
    expect(proposal.commands).toEqual([]);
  });

  it('deep depth adds one explorer per module and instructions for a big module that has none', async () => {
    const proposal = await planInit(input({ ...FIXTURE_FILES }, { depth: 'deep' }), SIGNAL);
    expect(proposal.explorers.map((e) => e.module)).toEqual(
      expect.arrayContaining(['packages/core', 'server/features/billing']),
    );
    expect(proposal.items.filter((i) => i.kind === 'module_instructions').map((i) => i.path)).toEqual([
      'server/features/billing/AGENTS.md',
    ]);
  });

  it("proposes an invariant for generated files, and no snapshot tripwire for a module's own instructions file (the lazy loader reads it whole)", async () => {
    const proposal = await planInit(input(), SIGNAL);
    // A nested CLAUDE.md is read from the repo when work enters its folder: a frozen copy would only go stale.
    expect(proposal.items.filter((item) => item.kind === 'tripwire')).toEqual([]);
    expect(JSON.stringify(proposal.items)).not.toContain('Never fetch in a component');
    expect(find(proposal, 'invariant')?.invariant).toMatchObject({
      status: 'proposed',
      origin: 'init',
      rule: { kind: 'forbid_path' },
    });
  });
});

describe('what /init never does', () => {
  it('keeps every existing instruction file byte-identical: none is targeted, and no new instructions file is proposed beside them', async () => {
    const proposal = await planInit(input(), SIGNAL);
    expect(proposal.keptFiles).toEqual(['CLAUDE.md', 'apps/web/CLAUDE.md']);
    const written = apply({ ...FIXTURE_FILES }, proposal.items);
    expect(written['CLAUDE.md']).toBe(FIXTURE_FILES['CLAUDE.md']);
    expect(written['apps/web/CLAUDE.md']).toBe(FIXTURE_FILES['apps/web/CLAUDE.md']);
    expect(proposal.items.some((item) => item.kind === 'instructions')).toBe(false);
  });

  it('proposes an AGENTS.md only when the project has no instruction file at all', async () => {
    const { 'CLAUDE.md': _a, 'apps/web/CLAUDE.md': _b, ...without } = FIXTURE_FILES;
    const proposal = await planInit(input({ ...without }), SIGNAL);
    expect(find(proposal, 'instructions')).toMatchObject({ path: 'AGENTS.md', action: 'create' });
  });

  it('keeps a target that already exists and was not written by /init', async () => {
    const proposal = await planInit(
      input({ ...FIXTURE_FILES, [`${FIXTURE_FOLDER}/knowledge/brief.md`]: 'my own brief\n' }),
      SIGNAL,
    );
    expect(proposal.keptTargets).toEqual([`${FIXTURE_FOLDER}/knowledge/brief.md`]);
    expect(find(proposal, 'brief')).toBeUndefined();
  });

  it('never reads a secret or a path the project blocks', async () => {
    const source = fixtureSource({
      ...FIXTURE_FILES,
      'docs/private/plan.md': 'x',
      'src/blocked.ts': 'export const hidden = 1;',
    });
    const proposal = await planInit(
      { ...input(), source, blocked: (path) => path.startsWith('docs/private') || path === 'src/blocked.ts' },
      SIGNAL,
    );
    expect(source.reads).not.toContain('.env');
    expect(source.reads).not.toContain('keys/server.pem');
    expect(source.reads).not.toContain('docs/private/plan.md');
    expect(source.reads).not.toContain('src/blocked.ts');
    expect(proposal.index.files.map((f) => f.path)).not.toContain('.env');
    expect(proposal.index.files.map((f) => f.path)).not.toContain('src/blocked.ts');
  });
});

describe('/init --refresh', () => {
  it('proposes nothing when nothing changed', async () => {
    const first = await planInit(input(), SIGNAL);
    const files = apply({ ...FIXTURE_FILES }, first.items);
    const again = await planInit(input(files, { previousManifest: first.manifest }), SIGNAL);
    expect(again.items).toEqual([]);
  });

  it('proposes only the differences after a change: the module map, not the glossary', async () => {
    const first = await planInit(input(), SIGNAL);
    const files = apply({ ...FIXTURE_FILES }, first.items);
    const grown = {
      ...files,
      'apps/web/src/extra.ts': "import { clamp } from '@fx/core';\nexport const x = clamp(1);\n",
    };
    const again = await planInit(input(grown, { previousManifest: first.manifest }), SIGNAL);
    const kinds = again.items.map((item) => item.kind);
    expect(kinds).toContain('brief');
    expect(kinds).not.toContain('glossary');
    expect(kinds).not.toContain('commands');
    expect(again.items.every((item) => item.action === 'update')).toBe(true);
  });

  it('never overwrites what a person edited: it comes back as a conflict to review, and unedited files still update', async () => {
    const first = await planInit(input(), SIGNAL);
    const files = apply({ ...FIXTURE_FILES }, first.items);
    files[`${FIXTURE_FOLDER}/knowledge/brief.md`] =
      `${files[`${FIXTURE_FOLDER}/knowledge/brief.md`] ?? ''}\nMy note.\n`;
    const grown = {
      ...files,
      'apps/web/src/extra.ts': "import { clamp } from '@fx/core';\nexport const x = clamp(1);\n",
    };
    const again = await planInit(input(grown, { previousManifest: first.manifest }), SIGNAL);
    expect(again.items.find((item) => item.kind === 'brief')?.action).toBe('conflict');
    expect(again.items.find((item) => item.kind === 'module_map')?.action).toBe('update');
    expect(apply(grown, again.items)[`${FIXTURE_FOLDER}/knowledge/brief.md`]).toContain('My note.');
  });

  it('proposes a deleted knowledge file again', async () => {
    const first = await planInit(input(), SIGNAL);
    const glossary = `${FIXTURE_FOLDER}/knowledge/glossary.md`;
    const files = Object.fromEntries(
      Object.entries(apply({ ...FIXTURE_FILES }, first.items)).filter(([path]) => path !== glossary),
    );
    const again = await planInit(input(files, { previousManifest: first.manifest }), SIGNAL);
    expect(again.items.map((i) => [i.kind, i.action])).toEqual([['glossary', 'create']]);
  });
});

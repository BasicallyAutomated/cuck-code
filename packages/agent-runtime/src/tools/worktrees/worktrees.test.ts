/**
 * The `worktrees` folder under the runtime's gate (devices D8): `list_worktrees` runs without asking; `wipe_worktree`
 * is a write the session's gate decides (asked under Ask first, refused under plan, the person's deny stops it before
 * the host is called); the canonical repository is refused before anything reaches the host; a tree holding work is
 * answered "ask the person", never wiped on a guess. Without the host's port the folder offers nothing.
 */
import { describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime, type Mode } from '../../index.ts';
import { done, fakePorts, scriptedModel } from '../../testing/index.ts';
import { attachHostExtension } from '../agents/extension.ts';
import { toolset, WORKTREES, type ProjectTreesView, type WorktreeView, type WorktreesToolPort } from './index.ts';

const tree: WorktreeView = {
  id: 'tree-1',
  projectId: 'p1',
  device: 'studio-pc',
  deviceOnline: true,
  machineId: 'm_studio',
  path: '/home/me/.cuck/worktrees/p1/feat_x',
  branch: 'feat/x',
  purpose: 'manual',
  status: 'active',
  dirtyFiles: 0,
  ahead: 0,
  behind: 1,
  holdsWork: false,
  lastSeenAt: '2026-11-21T10:00:00.000Z',
  missingInputs: [],
  wipeError: null,
};

const project: ProjectTreesView = {
  projectId: 'p1',
  canonical: { path: '/data/projects/p1', branch: 'main', head: 'a'.repeat(40) },
  trees: [tree, { ...tree, id: 'tree-dirty', dirtyFiles: 3, ahead: 1, holdsWork: true }],
};

function fakePort(): WorktreesToolPort & { readonly wiped: { treeId: string; mode: string | null }[] } {
  const wiped: { treeId: string; mode: string | null }[] = [];
  return {
    wiped,
    listProject: (_session, projectId) =>
      Promise.resolve(
        projectId === 'p1'
          ? { ok: true, value: project }
          : { ok: false, reason: 'withheld', message: 'not a project you may see' },
      ),
    listDevice: () =>
      Promise.resolve({
        ok: true,
        value: { machineId: 'm_studio', name: 'studio-pc', online: true, trees: [tree], queued: 0, hidden: 0 },
      }),
    wipe: (_session, input) => {
      wiped.push({ treeId: input.treeId, mode: input.mode });
      const holds = input.treeId === 'tree-dirty' && input.mode === null;
      return Promise.resolve({
        ok: true,
        value: {
          treeId: input.treeId,
          outcome: holds ? 'needs_choice' : 'wiped',
          refusal: null,
          dirtyFiles: holds ? 3 : 0,
          ahead: holds ? 1 : 0,
          savedTo: input.mode === 'save' ? 'wip/studio-pc/feat/x' : null,
          error: null,
        },
      });
    },
  };
}

async function turn(mode: Mode, calls: readonly { name: string; input: unknown }[], answer: 'allow_once' | 'deny') {
  const port = fakePort();
  const model = scriptedModel([
    [...calls.map((call, i) => ({ type: 'tool_use' as const, id: `c${String(i)}`, ...call })), done('tool_use')],
    [done('end_turn')],
  ]);
  const ports = attachHostExtension(fakePorts({ model }), WORKTREES, port);
  const runtime = createRuntime(
    ports,
    { ...CODE_PROFILE, toolFolders: ['worktrees'], maxStepsPerTurn: 4 },
    {
      jsonSchemaOf: () => ({ type: 'object' }),
    },
  );
  const session = await runtime.createSession({
    projectId: 'p1',
    title: 'trees',
    mode,
    ceiling: { max: 'bypass', reason: 'keys' },
  });
  const asked: { tool: string; target: string }[] = [];
  const result = await runtime.runTurn(
    session.id,
    'Tidy the trees.',
    {
      emit: () => undefined,
      askPerson: (request) => {
        asked.push({ tool: request.tool, target: request.target });
        return Promise.resolve(answer);
      },
    },
    new AbortController().signal,
  );
  const steps = result.steps.filter((step) => step.kind === 'tool');
  return { asked, wiped: port.wiped, steps };
}

const list = { name: 'list_worktrees', input: {} };
const wipe = (treeId: string, mode?: 'save' | 'discard') => ({
  name: 'wipe_worktree',
  input: mode === undefined ? { treeId } : { treeId, mode },
});

describe('worktree tools under the gate', () => {
  it('are offered only with the host’s port', () => {
    const base = fakePorts({ model: scriptedModel([[done('end_turn')]]) });
    expect(toolset.create({ ports: base, jsonSchemaOf: () => ({}) })).toEqual([]);
    const offered = toolset.create({
      ports: attachHostExtension(base, WORKTREES, fakePort()),
      jsonSchemaOf: () => ({}),
    });
    expect(offered.map((tool) => [tool.name, tool.readOnly])).toEqual([
      ['list_worktrees', true],
      ['wipe_worktree', false],
    ]);
  });

  it('ask: the list runs without asking; the wipe asks the person first, then runs', async () => {
    const { asked, wiped } = await turn('ask', [list, wipe('tree-1')], 'allow_once');
    expect(asked).toEqual([{ tool: 'wipe_worktree', target: 'wipe working tree tree-1' }]);
    expect(wiped).toEqual([{ treeId: 'tree-1', mode: null }]);
  });

  it('ask: the person’s deny stops the wipe before the host is called; plan refuses it without asking', async () => {
    const denied = await turn('ask', [wipe('tree-1')], 'deny');
    expect(denied.asked).toHaveLength(1);
    expect(denied.wiped).toEqual([]);
    const planned = await turn('plan', [wipe('tree-1')], 'allow_once');
    expect(planned.asked).toEqual([]);
    expect(planned.wiped).toEqual([]);
  });

  it('refuses the canonical repository, by any name, before anything reaches the host', async () => {
    for (const name of ['canonical', 'main', '/data/projects/p1']) {
      const { wiped, steps } = await turn('bypass', [wipe(name)], 'allow_once');
      expect(wiped).toEqual([]);
      expect(JSON.stringify(steps)).toContain('canonical repository');
    }
  });

  it('a tree holding work is not wiped without a choice: the model is told to ask save or discard', async () => {
    const guessed = await turn('bypass', [wipe('tree-dirty')], 'allow_once');
    expect(JSON.stringify(guessed.steps)).toContain('Ask the person whether to save it first');
    const saved = await turn('ask', [wipe('tree-dirty', 'save')], 'allow_once');
    expect(saved.asked[0]?.target).toBe('wipe working tree tree-dirty, saving its work first');
    expect(saved.wiped).toEqual([{ treeId: 'tree-dirty', mode: 'save' }]);
  });
});

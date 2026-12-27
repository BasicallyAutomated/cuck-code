/**
 * The harness in the loop (A2.24, A2.27, A2.28, A2.29): the runtime itself offers plan mode no write but the plan,
 * holds every change to the open plan (nothing before approval, edits inside the approved steps, a command that
 * changes files outside them stops the plan), fires tripwires at the step boundary, holds edits to the accepted
 * invariants and ends every finished task with a `known_unknowns` part. Each claim has its negative control: the same
 * turn without the harness (`runTurn` with no `harness`) lets the change through, a lookalike path does not fire, a
 * proposed invariant enforces nothing, a read-only turn gets no part.
 */
import { FIXTURE_FOLDER } from '../../../fixtures/brands/project-folder.ts';
import { describe, expect, it } from 'vitest';
import {
  approvePlan,
  filePlanStore,
  parsePlanFile,
  planPath,
  toolHostFiles,
  CODE_PROFILE,
  createRuntime,
  runTurn,
  type AgentSession,
  type Invariant,
  type ModeCeiling,
  type RuntimeEvent,
  type StepToolOutcome,
  type SurfaceProfile,
  type ToolHostPort,
  type Tripwire,
  type VerifierReport,
} from '@cuckcode/agent-runtime';
import { defineTool, defineToolSet } from '@cuckcode/agent-runtime/tools';
import {
  done,
  fakePorts,
  manualClock,
  memorySessionStore,
  countingIds,
  scriptedModel,
} from '@cuckcode/agent-runtime/testing';
import type { PermissionRequest } from '../../../../packages/tool-host/src/protocol/index.ts';
import { person, strings } from '../support.ts';

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['planning', 'local'], maxStepsPerTurn: 8 };
const CEILING: ModeCeiling = { max: 'bypass', reason: 'keys' };
const PROJECT = 'p1';

interface World {
  readonly files: Map<string, string>;
  /** Bumped on every write: what the host's etag is made of. */
  readonly versions: Map<string, number>;
  readonly status: Map<string, string>;
  readonly writes: string[];
  handler: ((request: PermissionRequest, signal: AbortSignal) => Promise<string>) | null;
}

const ok = (output: unknown) => ({ ok: true, output }) as never;
const missing = () => ({ ok: false, error: { code: 'not_found', message: 'no such file' } }) as never;

/** A tool host over a map of files and a git status, enough for the critic's probe, reads and the scope watch. */
function fakeHost(world: World): ToolHostPort {
  return {
    hello: () => Promise.resolve({}) as never,
    call({ tool, input }) {
      const path = (input as { path?: string }).path ?? '';
      const etag = `e${String(world.versions.get(path) ?? 0)}`;
      if (tool === 'fs.stat') return Promise.resolve(world.files.has(path) ? ok({ path, etag }) : missing());
      if (tool === 'fs.write') {
        const content = (input as { content: string }).content;
        world.files.set(path, content);
        world.versions.set(path, (world.versions.get(path) ?? 0) + 1);
        if (!world.status.has(path)) world.status.set(path, '?/?');
        return Promise.resolve(ok({ path, etag, size: content.length, created: true }));
      }
      if (tool === 'fs.glob') {
        const pattern = (input as { pattern: string }).pattern;
        const prefix = pattern.slice(0, pattern.indexOf('*'));
        const paths = [...world.files.keys()].filter((file) => file.startsWith(prefix) && file.endsWith('.md'));
        return Promise.resolve(ok({ paths: paths.sort(), truncated: false }));
      }
      if (tool === 'fs.read') {
        const content = world.files.get(path);
        return Promise.resolve(content === undefined ? missing() : ok({ path, content, binary: false }));
      }
      if (tool === 'git.status') {
        const files = [...world.status].map(([file, state]) => {
          const [index, worktree] = state.split('/');
          return { path: file, index, worktree };
        });
        return Promise.resolve(ok({ files, clean: files.length === 0 }));
      }
      return Promise.resolve({ ok: false, error: { code: 'unsupported', message: tool } } as never);
    },
    setMode: () => Promise.resolve(),
    onPermissionRequest(handler) {
      world.handler = handler;
      return () => {
        world.handler = null;
      };
    },
  };
}

function localTools(world: World) {
  const touch = (path: string, content: string): void => {
    world.writes.push(path);
    world.files.set(path, content);
    world.versions.set(path, (world.versions.get(path) ?? 0) + 1);
    world.status.set(path, ' /M');
  };
  return defineToolSet('local', () => [
    defineTool({
      name: 'write_note',
      description: 'Writes a whole file.',
      input: strings('path', 'content'),
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'edit',
      tier: 1,
      target: (input) => input.path,
      execute(_context, input) {
        touch(input.path, input.content);
        return Promise.resolve({ ok: true, value: 'written' });
      },
    }),
    defineTool({
      name: 'patch_note',
      description: 'Appends to a file (a partial edit: no whole content).',
      input: strings('path', 'text'),
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'edit',
      tier: 1,
      target: (input) => input.path,
      execute(_context, input) {
        touch(input.path, `${world.files.get(input.path) ?? ''}${input.text}`);
        return Promise.resolve({ ok: true, value: 'patched' });
      },
    }),
    defineTool({
      name: 'read_note',
      description: 'Reads a file.',
      input: strings('path'),
      inputJsonSchema: { type: 'object' },
      readOnly: true,
      effect: 'edit',
      tier: 1,
      target: (input) => input.path,
      execute: (_context, input) => Promise.resolve({ ok: true, value: world.files.get(input.path) ?? '' }),
    }),
    defineTool({
      name: 'run_gen',
      description: 'Runs a generator (a command that writes a file).',
      input: strings('out'),
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'execute',
      tier: 1,
      target: (input) => `gen ${input.out}`,
      execute(_context, input) {
        world.writes.push(`gen:${input.out}`);
        world.files.set(input.out, 'generated');
        world.versions.set(input.out, (world.versions.get(input.out) ?? 0) + 1);
        world.status.set(input.out, '?/?');
        return Promise.resolve({ ok: true, value: 'generated' });
      },
    }),
    defineTool({
      name: 'host_write',
      description: 'A command the host runs, which asks the runtime before each file it writes.',
      input: strings('file'),
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'execute',
      tier: 1,
      gatedBy: 'host',
      target: (input) => `write ${input.file}`,
      async execute(context, input) {
        const request: PermissionRequest = {
          requestId: 'r1',
          callId: 'c1',
          tool: 'fs.write',
          category: 'edit',
          target: input.file,
          sessionRule: 'edit',
          options: ['allow_once', 'deny'],
        };
        const answer = (await world.handler?.(request, context.signal)) ?? 'deny';
        if (answer === 'deny') return { ok: false, reason: 'refused', message: 'the host was refused' };
        touch(input.file, 'host');
        return { ok: true, value: answer };
      },
    }),
  ]);
}

function setup(options: {
  readonly replies: Parameters<typeof scriptedModel>[0];
  readonly tripwires?: readonly Tripwire[];
  readonly invariants?: readonly Invariant[];
  readonly verifier?: VerifierReport | null;
  readonly memory?: Readonly<Record<string, string>>;
  /** Keep plans as `<data folder>/plans/*.md` in the project's files (through the host), not in memory. */
  readonly planFiles?: boolean;
}) {
  const world: World = {
    files: new Map([
      ['src/a.ts', 'export const a = 1;\n'],
      ['src/b.ts', 'export const b = 1;\n'],
    ]),
    versions: new Map(),
    status: new Map(),
    writes: [],
    handler: null,
  };
  const clock = manualClock(1_000);
  const newId = countingIds();
  const model = scriptedModel(options.replies);
  const sessions = memorySessionStore(newId, clock, options.tripwires ?? []);
  const toolHost = fakeHost(world);
  const ports = fakePorts({ model, toolHost, clock, newId, sessions });
  const verifier = options.verifier;
  const runtime = createRuntime(ports, PROFILE, {
    jsonSchemaOf: () => ({ type: 'object' }),
    extraToolSets: [localTools(world)],
    harness: {
      dataFolder: FIXTURE_FOLDER,
      ...(options.planFiles === true ? { planStore: filePlanStore(toolHostFiles(toolHost), FIXTURE_FOLDER) } : {}),
      invariants: () => Promise.resolve(options.invariants ?? []),
      tripwireText: (tripwire) => Promise.resolve(options.memory?.[tripwire.memoryId] ?? null),
      ...(verifier === undefined ? {} : { verifier: () => Promise.resolve(verifier) }),
    },
  });
  return { runtime, ports, model, world, clock };
}

const call = (id: string, name: string, input: unknown) => ({ type: 'tool_use', id, name, input }) as const;
const calls = (...list: ReturnType<typeof call>[]) => [...list, done('tool_use')];
const end = [{ type: 'text.delta', text: 'done' } as const, done('end_turn')];

const PLAN = {
  title: 'Change a',
  context: 'a needs a new value',
  steps: [{ id: 's1', title: 'edit a', files: [{ path: 'src/a.ts' }], check: 'the unit test of a' }],
};

function toolOutcomes(events: readonly RuntimeEvent[]) {
  return events.flatMap((event) =>
    event.type === 'step' && event.step.kind === 'tool' ? [{ name: event.step.call.name, ...event.step }] : [],
  );
}

const messageOf = (outcome: StepToolOutcome | undefined): string =>
  outcome === undefined || outcome.ok ? '' : outcome.message;

const knownUnknowns = (events: readonly RuntimeEvent[]) =>
  events.flatMap((event) => (event.type === 'part' && event.part.type === 'known_unknowns' ? [event.part] : []));

/** Puts an approved plan on the session: submitted in plan mode, approved by the person, then the work mode. */
async function approved(world: ReturnType<typeof setup>, session: AgentSession, mode: 'acceptEdits' | 'bypass') {
  const { runtime } = world;
  const io = person();
  await runtime.runTurn(session.id, 'plan it', io, new AbortController().signal);
  const result = await approvePlan(runtime.harness.planStore, session.id, 'all', 2_000);
  expect(result.ok).toBe(true);
  await runtime.setMode(session.id, mode, CEILING);
}

describe('plan mode in the loop (A2.24)', () => {
  it('offers no write tool but the plan, and the mode is read again at every call', async () => {
    const { runtime, model } = setup({ replies: [end, end] });
    const planning = await runtime.createSession({ projectId: PROJECT, title: 's', mode: 'plan', ceiling: CEILING });
    await runtime.runTurn(planning.id, 'look', person(), new AbortController().signal);
    const offered = model.requests[0]?.tools.map((tool) => tool.name) ?? [];
    expect(offered).toContain('submit_plan');
    expect(offered).toContain('read_note');
    expect(offered).toContain('repo_impact');
    for (const write of ['write_note', 'patch_note', 'run_gen', 'host_write', 'record_deviation', 'finish_task'])
      expect(offered).not.toContain(write);
    // The visible starting context (A2.31) lists what plan mode sends, not the whole catalogue.
    const context = await runtime.startingContext(planning.id, new AbortController().signal);
    expect(context.items.find((item) => item.kind === 'tools')?.label).toBe(`${String(offered.length)} tools`);
    // Negative control: the same catalogue in a work mode offers the writes.
    await runtime.setMode(planning.id, 'acceptEdits', CEILING);
    await runtime.runTurn(planning.id, 'work', person(), new AbortController().signal);
    expect(model.requests[1]?.tools.map((tool) => tool.name)).toContain('write_note');
  });

  it('refuses a write the model names anyway, and lets the plan itself through the gate', async () => {
    const { runtime, world } = setup({
      replies: [
        calls(call('1', 'write_note', { path: 'src/a.ts', content: 'x' })),
        calls(call('2', 'submit_plan', PLAN)),
      ],
    });
    const session = await runtime.createSession({ projectId: PROJECT, title: 's', mode: 'plan', ceiling: CEILING });
    const io = person();
    await runtime.runTurn(session.id, 'plan it', io, new AbortController().signal);
    const [write, submit] = toolOutcomes(io.events);
    expect(write?.decision).toBe('refused');
    expect(world.writes).toEqual([]);
    expect(submit?.outcome.ok).toBe(true);
    expect(submit?.decision).toBe('mode');
    const plan = await runtime.harness.planStore.current(session.id);
    expect(plan?.status).toBe('critiqued');
    expect(io.events.some((event) => event.type === 'part' && event.part.type === 'plan_step')).toBe(true);
  });

  it('hands the turn to the person the moment a plan waits for approval (backlog submit-plan-parked-question-never-surfaced)', async () => {
    // "Long Research" (2026-12-09): submit_plan answered "the plan is waiting for the person" and the turn went on,
    // re-reading files and re-submitting the same plan until the person pressed Stop; no approval reached them.
    const { runtime, ports } = setup({
      replies: [
        calls(call('p', 'submit_plan', PLAN)),
        calls(call('r', 'read_note', { path: 'src/a.ts' })),
        calls(call('p2', 'submit_plan', PLAN)),
        end,
      ],
    });
    const session = await runtime.createSession({ projectId: PROJECT, title: 's', mode: 'plan', ceiling: CEILING });
    const io = person();
    const turn = await runtime.runTurn(session.id, 'plan it', io, new AbortController().signal);
    expect(turn.status).toBe('done');
    expect(turn.steps.filter((step) => step.kind === 'model')).toHaveLength(1);
    const [submit] = toolOutcomes(io.events);
    expect(toolOutcomes(io.events)).toHaveLength(1);
    expect(submit?.outcome).toMatchObject({ ok: true, value: { parked: true, status: 'critiqued', problems: [] } });
    expect(JSON.stringify(submit?.outcome)).toContain('The turn ends here');
    expect((await ports.sessions.getSession(session.id))?.status).toBe('parked');
    expect((await runtime.harness.planStore.current(session.id))?.status).toBe('critiqued');
  });

  it('negative control: a plan with problems goes back to the planner, and the turn carries on', async () => {
    const ghost = { ...PLAN, steps: [{ ...PLAN.steps[0], files: [{ path: 'src/ghost.ts' }] }] };
    const { runtime } = setup({ replies: [calls(call('p', 'submit_plan', ghost)), end] });
    const session = await runtime.createSession({ projectId: PROJECT, title: 's', mode: 'plan', ceiling: CEILING });
    const io = person();
    const turn = await runtime.runTurn(session.id, 'plan it', io, new AbortController().signal);
    const [submit] = toolOutcomes(io.events);
    expect(submit?.outcome).toMatchObject({ ok: true, value: { status: 'draft' } });
    expect(JSON.stringify(submit?.outcome)).not.toContain('"parked":true');
    expect(turn.steps.filter((step) => step.kind === 'model')).toHaveLength(2);
  });

  it('runs nothing before approval; after it, an edit no step names is allowed and recorded on the plan (2026-11-26)', async () => {
    const w = setup({
      replies: [
        calls(call('p', 'submit_plan', PLAN)),
        calls(call('1', 'write_note', { path: 'src/a.ts', content: 'early' })),
        end,
        calls(call('2', 'write_note', { path: 'src/a.ts', content: 'ok' })),
        calls(call('3', 'write_note', { path: 'src/b.ts', content: 'beyond' })),
        end,
      ],
    });
    const session = await w.runtime.createSession({ projectId: PROJECT, title: 's', mode: 'plan', ceiling: CEILING });
    await w.runtime.runTurn(session.id, 'plan it', person(), new AbortController().signal);
    await w.runtime.setMode(session.id, 'bypass', CEILING);
    const early = person();
    await w.runtime.runTurn(session.id, 'go', early, new AbortController().signal);
    expect(toolOutcomes(early.events)[0]?.outcome).toMatchObject({ ok: false, reason: 'refused' });
    expect(w.world.writes).toEqual([]);
    expect((await approvePlan(w.runtime.harness.planStore, session.id, 'all', 2_000)).ok).toBe(true);
    const after = person();
    await w.runtime.runTurn(session.id, 'go', after, new AbortController().signal);
    const [inside, outside] = toolOutcomes(after.events);
    expect(inside?.outcome.ok).toBe(true);
    expect(outside?.outcome.ok).toBe(true);
    expect(w.world.writes).toEqual(['src/a.ts', 'src/b.ts']);
    const plan = await w.runtime.harness.planStore.current(session.id);
    expect(plan?.status).toBe('approved');
    expect(plan?.deviations.some((entry) => entry.reason.includes('src/b.ts') && !entry.beyondScope)).toBe(true);
  });

  it('negative control: the same turn without the harness writes outside the plan', async () => {
    const w = setup({ replies: [calls(call('3', 'write_note', { path: 'src/b.ts', content: 'beyond' })), end] });
    const session = await w.runtime.createSession({ projectId: PROJECT, title: 's', mode: 'bypass', ceiling: CEILING });
    await w.runtime.harness.planStore.save({
      id: 'plan-x',
      projectId: PROJECT,
      sessionId: session.id,
      version: 1,
      document: { ...PLAN, decisions: [], lanes: [], risks: [], assumptions: [], knownUnknowns: [], steps: [] },
      status: 'critiqued',
      critique: { ok: true, problems: [] },
      approvedStepIds: [],
      progress: {},
      deviations: [],
      createdAt: 0,
      updatedAt: 0,
    } as never);
    await runTurn(
      {
        ports: w.ports,
        profile: PROFILE,
        tools: w.runtime.catalogue.forFolders(['planning', 'local']),
        system: () => '',
      },
      session,
      'go',
      person(),
      new AbortController().signal,
    );
    expect(w.world.writes).toEqual(['src/b.ts']);
  });

  it('records, and does not stop for, a command that changes a project file no approved step names', async () => {
    const w = setup({
      replies: [
        calls(call('p', 'submit_plan', PLAN)),
        calls(call('g1', 'run_gen', { out: 'src/a.ts' })),
        calls(call('g2', 'run_gen', { out: `${FIXTURE_FOLDER}/worktrees/lane-1/a.ts` })),
        calls(call('g3', 'run_gen', { out: 'src/gen.ts' })),
        calls(call('w', 'write_note', { path: 'src/a.ts', content: 'after' })),
        end,
      ],
    });
    const session = await w.runtime.createSession({ projectId: PROJECT, title: 's', mode: 'plan', ceiling: CEILING });
    await approved(w, session, 'bypass');
    const io = person();
    await w.runtime.runTurn(session.id, 'go', io, new AbortController().signal);
    const [inScope, otherTree, beyond, laterWrite] = toolOutcomes(io.events);
    expect(inScope?.outcome.ok).toBe(true);
    expect(otherTree?.outcome.ok).toBe(true);
    expect(beyond?.outcome.ok).toBe(true);
    const plan = await w.runtime.harness.planStore.current(session.id);
    expect(plan?.status).toBe('approved');
    expect(plan?.deviations.some((entry) => entry.reason.includes('src/gen.ts') && !entry.beyondScope)).toBe(true);
    expect(laterWrite?.outcome.ok).toBe(true);
  });

  it("lets the host's own edits to a project file no step names through, inside the project", async () => {
    const w = setup({
      replies: [
        calls(call('p', 'submit_plan', PLAN)),
        calls(call('h1', 'host_write', { file: 'src/a.ts' })),
        calls(call('h2', 'host_write', { file: 'src/b.ts' })),
        end,
      ],
    });
    const session = await w.runtime.createSession({ projectId: PROJECT, title: 's', mode: 'plan', ceiling: CEILING });
    await approved(w, session, 'bypass');
    const io = person();
    await w.runtime.runTurn(session.id, 'go', io, new AbortController().signal);
    const [inside, outside] = toolOutcomes(io.events);
    expect(inside?.outcome.ok).toBe(true);
    expect(outside?.outcome.ok).toBe(true);
    expect(w.world.writes).toEqual(['src/a.ts', 'src/b.ts']);
  });
});

describe('plans as documents in the project (A2.24)', () => {
  it(`keeps the plan in ${FIXTURE_FOLDER}/plans/, where a new runtime on the same files finds it approved`, async () => {
    const w = setup({
      planFiles: true,
      replies: [
        calls(call('p', 'submit_plan', PLAN)),
        calls(call('w', 'write_note', { path: 'src/a.ts', content: 'ok' })),
        end,
      ],
    });
    const session = await w.runtime.createSession({ projectId: PROJECT, title: 's', mode: 'plan', ceiling: CEILING });
    await approved(w, session, 'bypass');
    const plan = await w.runtime.harness.planStore.current(session.id);
    const text = w.world.files.get(planPath(FIXTURE_FOLDER, plan?.id ?? ''));
    expect(text).toContain('# Change a');
    expect(parsePlanFile(text ?? '').at(-1)?.status).toBe('approved');
    // A second store over the same files (another request, another surface) reads the same approved plan.
    const again = filePlanStore(toolHostFiles(w.ports.toolHost as ToolHostPort), FIXTURE_FOLDER);
    expect((await again.current(session.id))?.status).toBe('approved');
    const io = person();
    await w.runtime.runTurn(session.id, 'go', io, new AbortController().signal);
    expect(toolOutcomes(io.events)[0]?.outcome.ok).toBe(true);
  });

  it('refuses an edit of a plan file in every mode, plan or no plan', async () => {
    const w = setup({
      replies: [calls(call('1', 'write_note', { path: `./${FIXTURE_FOLDER}/plans/forged.md`, content: 'x' })), end],
    });
    const session = await w.runtime.createSession({ projectId: PROJECT, title: 's', mode: 'bypass', ceiling: CEILING });
    const io = person();
    await w.runtime.runTurn(session.id, 'go', io, new AbortController().signal);
    expect(toolOutcomes(io.events)[0]?.outcome).toMatchObject({ ok: false, reason: 'refused' });
    expect(w.world.writes).toEqual([]);
  });

  it('a command that rewrites the approved plan file stops the plan, and the real record is written back', async () => {
    const target = { path: '' };
    const w = setup({
      planFiles: true,
      replies: [calls(call('p', 'submit_plan', PLAN)), () => calls(call('g', 'run_gen', { out: target.path })), end],
    });
    const session = await w.runtime.createSession({ projectId: PROJECT, title: 's', mode: 'plan', ceiling: CEILING });
    await approved(w, session, 'bypass');
    target.path = planPath(FIXTURE_FOLDER, (await w.runtime.harness.planStore.current(session.id))?.id ?? '');
    const io = person();
    await w.runtime.runTurn(session.id, 'go', io, new AbortController().signal);
    const [forge] = toolOutcomes(io.events);
    expect(messageOf(forge?.outcome)).toContain('outside the approved plan');
    const text = w.world.files.get(target.path) ?? '';
    expect(text).not.toBe('generated');
    expect(parsePlanFile(text).at(-1)?.status).toBe('needs_reapproval');
  });
});

describe('tripwires at the step boundary (A2.27)', () => {
  const wire: Tripwire = {
    id: 't1',
    projectId: PROJECT,
    trigger: { pathGlob: 'server/db/**' },
    memoryId: 'm1',
    createdAt: 0,
  };
  const memory = { m1: 'every write goes through DbService' };
  const noticeCount = (messages: readonly { content: readonly { type: string; text?: string }[] }[]) =>
    messages
      .flatMap((message) => message.content)
      .filter((part) => part.type === 'text' && part.text?.includes('DbService')).length;

  it('puts the memory in front of the model after the step that touched its glob, once per session', async () => {
    const w = setup({
      tripwires: [wire],
      memory,
      replies: [
        calls(call('1', 'read_note', { path: 'server/db/query.ts' })),
        calls(call('2', 'read_note', { path: 'server/db/other.ts' })),
        end,
      ],
    });
    const session = await w.runtime.createSession({ projectId: PROJECT, title: 's', mode: 'ask', ceiling: CEILING });
    await w.runtime.runTurn(session.id, 'look', person(), new AbortController().signal);
    expect(noticeCount(w.model.requests[1]?.messages ?? [])).toBe(1);
    expect(noticeCount(w.model.requests[2]?.messages ?? [])).toBe(1);
    // The notice rides in the step's results message, after the tool result it followed.
    const carrying = w.model.requests[1]?.messages.find((message) =>
      message.content.some((part) => part.type === 'text' && part.text.includes('DbService')),
    );
    expect(carrying?.role).toBe('user');
    expect(carrying?.content[0]).toMatchObject({ type: 'tool_result' });
    const notice = carrying?.content.at(-1);
    expect(notice?.type === 'text' ? notice.text : '').toContain('[project memory m1');
  });

  it('negative control: a lookalike folder, or no matching step, fires nothing', async () => {
    const w = setup({
      tripwires: [wire],
      memory,
      replies: [calls(call('1', 'read_note', { path: 'server/dbx/query.ts' })), end],
    });
    const session = await w.runtime.createSession({ projectId: PROJECT, title: 's', mode: 'ask', ceiling: CEILING });
    await w.runtime.runTurn(session.id, 'look', person(), new AbortController().signal);
    expect(noticeCount(w.model.requests[1]?.messages ?? [])).toBe(0);
  });
});

describe('invariants at the gate (A2.28)', () => {
  const invariant = (rule: Invariant['rule'], status: Invariant['status']): Invariant => ({
    id: `inv-${rule.kind}`,
    projectId: PROJECT,
    title: rule.kind,
    why: 'test',
    rule,
    severity: 'error',
    origin: 'init',
    status,
    createdAt: 0,
  });

  it('refuses an edit under an accepted forbidden path; a proposed one enforces nothing', async () => {
    for (const status of ['accepted', 'proposed'] as const) {
      const w = setup({
        invariants: [invariant({ kind: 'forbid_path', pathGlob: 'gen/**' }, status)],
        replies: [calls(call('1', 'write_note', { path: 'gen/out.ts', content: 'x' })), end],
      });
      const session = await w.runtime.createSession({
        projectId: PROJECT,
        title: 's',
        mode: 'bypass',
        ceiling: CEILING,
      });
      await w.runtime.runTurn(session.id, 'go', person(), new AbortController().signal);
      expect(w.world.writes).toEqual(status === 'accepted' ? [] : ['gen/out.ts']);
    }
  });

  it('checks a whole new content before it is written, and a partial edit after it ran', async () => {
    const w = setup({
      invariants: [invariant({ kind: 'forbid_pattern', pathGlob: 'src/**', pattern: 'console\\.log' }, 'accepted')],
      replies: [
        calls(call('1', 'write_note', { path: 'src/a.ts', content: 'console.log(1)\n' })),
        calls(call('2', 'patch_note', { path: 'src/b.ts', text: 'console.log(2)\n' })),
        calls(call('3', 'patch_note', { path: 'src/a.ts', text: 'export const c = 3;\n' })),
        end,
      ],
    });
    const session = await w.runtime.createSession({ projectId: PROJECT, title: 's', mode: 'bypass', ceiling: CEILING });
    const io = person();
    await w.runtime.runTurn(session.id, 'go', io, new AbortController().signal);
    const [whole, partial, clean] = toolOutcomes(io.events);
    expect(whole?.outcome).toMatchObject({ ok: false, reason: 'refused' });
    expect(partial?.outcome).toMatchObject({ ok: false, reason: 'failed' });
    expect(messageOf(partial?.outcome)).toContain('fix it');
    expect(clean?.outcome.ok).toBe(true);
    expect(w.world.writes).toEqual(['src/b.ts', 'src/a.ts']);
  });
});

describe('known unknowns at the end of every finished task (A2.29)', () => {
  it('emits the part itself when a task that changed something ends, saying no verifier ran', async () => {
    const w = setup({ replies: [calls(call('1', 'write_note', { path: 'src/a.ts', content: 'x' })), end] });
    const session = await w.runtime.createSession({ projectId: PROJECT, title: 's', mode: 'bypass', ceiling: CEILING });
    const io = person();
    await w.runtime.runTurn(session.id, 'go', io, new AbortController().signal);
    const parts = knownUnknowns(io.events);
    expect(parts).toHaveLength(1);
    expect(JSON.stringify(parts[0])).toContain('no verifier ran on this task');
  });

  it('states an empty list when the verifier covers everything, and names an invariant the task broke', async () => {
    const covered = setup({
      verifier: {
        checksRun: [{ name: 'unit', ok: true }],
        checksSkipped: [],
        changedPaths: ['src/a.ts'],
        coveredPaths: ['src/a.ts'],
      },
      replies: [calls(call('1', 'write_note', { path: 'src/a.ts', content: 'x' })), end],
    });
    const s1 = await covered.runtime.createSession({
      projectId: PROJECT,
      title: 's',
      mode: 'bypass',
      ceiling: CEILING,
    });
    const io1 = person();
    await covered.runtime.runTurn(s1.id, 'go', io1, new AbortController().signal);
    expect(knownUnknowns(io1.events)[0]).toMatchObject({ type: 'known_unknowns', items: [] });

    const warned = setup({
      invariants: [
        {
          id: 'inv-w',
          projectId: PROJECT,
          title: 'no TODO',
          why: 'test',
          rule: { kind: 'forbid_pattern', pathGlob: 'src/**', pattern: 'TODO' },
          severity: 'warning',
          origin: 'manual',
          status: 'accepted',
          createdAt: 0,
        },
      ],
      replies: [calls(call('1', 'write_note', { path: 'src/a.ts', content: '// TODO later\n' })), end],
    });
    const s2 = await warned.runtime.createSession({ projectId: PROJECT, title: 's', mode: 'bypass', ceiling: CEILING });
    const io2 = person();
    await warned.runtime.runTurn(s2.id, 'go', io2, new AbortController().signal);
    expect(warned.world.writes).toEqual(['src/a.ts']);
    expect(JSON.stringify(knownUnknowns(io2.events)[0])).toContain('invariant \\"no TODO\\"');
  });

  it('in Ask first, finish_task reports without asking the person; a write still asks (overnight 2026-11-19)', async () => {
    const w = setup({
      replies: [
        calls(call('1', 'write_note', { path: 'src/a.ts', content: 'x' })),
        calls(call('2', 'finish_task', { assumptions: [] })),
        end,
      ],
    });
    const session = await w.runtime.createSession({ projectId: PROJECT, title: 's', mode: 'ask', ceiling: CEILING });
    const io = person();
    await w.runtime.runTurn(session.id, 'go', io, new AbortController().signal);
    expect(io.asked.map((asked) => asked.tool)).toEqual(['write_note']);
    expect(knownUnknowns(io.events)).toHaveLength(1);
  });

  it('negative controls: a read-only turn has no part, and finish_task is not repeated', async () => {
    const reading = setup({ replies: [calls(call('1', 'read_note', { path: 'src/a.ts' })), end] });
    const s1 = await reading.runtime.createSession({
      projectId: PROJECT,
      title: 's',
      mode: 'bypass',
      ceiling: CEILING,
    });
    const io1 = person();
    await reading.runtime.runTurn(s1.id, 'look', io1, new AbortController().signal);
    expect(knownUnknowns(io1.events)).toHaveLength(0);

    const finishing = setup({
      replies: [
        calls(call('1', 'write_note', { path: 'src/a.ts', content: 'x' })),
        calls(call('2', 'finish_task', { assumptions: ['a is unused elsewhere'] })),
        end,
      ],
    });
    const s2 = await finishing.runtime.createSession({
      projectId: PROJECT,
      title: 's',
      mode: 'bypass',
      ceiling: CEILING,
    });
    const io2 = person();
    await finishing.runtime.runTurn(s2.id, 'go', io2, new AbortController().signal);
    expect(knownUnknowns(io2.events)).toHaveLength(1);
  });
});

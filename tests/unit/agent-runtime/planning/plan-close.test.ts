/**
 * Closing a plan (2026-11-29): a closed plan keeps its open steps as left open, stops holding the work (the gate, the
 * stores' open plan), and is no longer recited. `close_plan` asks the person in every mode and closes nothing on the
 * agent's word. Each claim has its negative control: the same edit under the still-approved plan is refused, the same
 * trailer without the loop's plan state still recites the step, a refused ask leaves the plan open.
 */
import { FIXTURE_FOLDER } from '../../../fixtures/brands/project-folder.ts';
import { describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  approve,
  closePlan,
  closeSessionPlan,
  contextShapePort,
  createRuntime,
  decideAction,
  filePlanStore,
  memoryFiles,
  memoryPlanStore,
  newPlan,
  planMarkdown,
  recitationTrailer,
  withCritique,
  withRefusal,
  type KnownUnknownsPartShape,
  type ModeCeiling,
  type ModelMessage,
  type PlanDocument,
  type PlanRecord,
  type PlanStore,
  type RuntimeEvent,
  type SurfaceProfile,
} from '@cuckcode/agent-runtime';
import { QUALITY_ALL_OFF, qualityHooks } from '@cuckcode/agent-runtime/quality';
import {
  countingIds,
  done,
  fakePorts,
  manualClock,
  memorySessionStore,
  scriptedModel,
} from '@cuckcode/agent-runtime/testing';
import { defineTool, defineToolSet } from '@cuckcode/agent-runtime/tools';
import type { PermissionDecision } from '../../../../packages/tool-host/src/protocol/index.ts';
import { person, strings } from '../support.ts';

const DOC: PlanDocument = {
  title: 'Cache the prices',
  context: 'The price list is read on every page.',
  decisions: [],
  steps: [
    {
      id: 's1',
      title: 'add the cache',
      files: [{ path: 'src/a.ts', isNew: false }],
      reuses: [],
      check: 'a test',
      laneId: null,
      estimate: null,
    },
    {
      id: 's2',
      title: 'read through it',
      files: [{ path: 'src/b.ts', isNew: false }],
      reuses: [],
      check: 'b test',
      laneId: null,
      estimate: null,
    },
  ],
  lanes: [],
  risks: [],
  assumptions: [],
  knownUnknowns: [],
};

/** Approved for `steps` (s1 only by default: s2's file is held), s1 done. */
function approvedPlan(sessionId = 'sess', steps: readonly string[] = ['s1']): PlanRecord {
  const critiqued = withCritique(
    newPlan({ id: 'plan-1', projectId: 'p', sessionId, document: DOC, now: 1 }),
    { ok: true, problems: [] },
    2,
  );
  const result = approve(critiqued, steps, 3);
  if (!result.ok) throw new Error(result.reason);
  return { ...result.plan, progress: { s1: 'done', s2: 'pending' } };
}

const editOf = (plan: PlanRecord | null, path: string) =>
  decideAction({
    mode: 'bypass',
    tool: { name: 'write_file', folder: 'files', readOnly: false },
    effect: 'edit',
    paths: [path],
    plan,
    dataFolder: FIXTURE_FOLDER,
  });

describe('closing a plan: the record', () => {
  it('ends closed with the open steps left open, never deleted; done when nothing is left', () => {
    const plan = approvedPlan();
    const closed = closePlan(plan, { by: 'user-1', now: 50 });
    expect(closed.status).toBe('closed');
    expect(closed.closure).toEqual({ at: 50, by: 'user-1', leftOpen: ['s2'] });
    // Nothing of the history is lost: the steps, their progress, the approval and the version stay.
    expect(closed.document).toEqual(plan.document);
    expect(closed.progress).toEqual(plan.progress);
    expect(closed.approvedStepIds).toEqual(['s1']);
    expect(closed.version).toBe(plan.version);
    const markdown = planMarkdown(closed);
    expect(markdown).toContain('closed');
    expect(markdown).toContain('## Closed');
    expect(markdown).toContain('- s2. read through it (pending)');
    const finished = closePlan({ ...plan, progress: { s1: 'done', s2: 'skipped' } }, { by: null, now: 60 });
    expect(finished.status).toBe('done');
    expect(finished.closure?.leftOpen).toEqual([]);
  });

  it('keeps a refusal once when it repeats', () => {
    const once = withRefusal(approvedPlan(), 'src/b.ts: not approved', 10);
    expect(once.deviations).toEqual([
      { at: 10, stepId: null, reason: 'src/b.ts: not approved', beyondScope: false, refused: true },
    ]);
    expect(withRefusal(once, 'src/b.ts: not approved', 11)).toBe(once);
    expect(withRefusal(once, 'src/c.ts: outside', 12).deviations).toHaveLength(2);
  });
});

describe('closing a plan: the gate and the stores', () => {
  it('a closed plan holds nothing: an edit of a step that was never approved runs (negative control: refused while open)', () => {
    const open = approvedPlan();
    expect(editOf(open, 'src/b.ts')).toMatchObject({ allow: false });
    expect(editOf(closePlan(open, { by: null, now: 9 }), 'src/b.ts')).toEqual({ allow: true });
    // A plan stopped for re-approval refuses every change; closed, it refuses none.
    const stopped: PlanRecord = { ...open, status: 'needs_reapproval', approvedStepIds: [] };
    expect(editOf(stopped, 'src/a.ts')).toMatchObject({ allow: false });
    expect(editOf(closePlan(stopped, { by: null, now: 9 }), 'src/a.ts')).toEqual({ allow: true });
  });

  it('close_plan passes the plan gate even when the plan stopped for re-approval; a lookalike does not', () => {
    const stopped: PlanRecord = { ...approvedPlan(), status: 'needs_reapproval', approvedStepIds: [] };
    const call = (folder: string) =>
      decideAction({
        mode: 'bypass',
        tool: { name: 'close_plan', folder, readOnly: false },
        effect: 'memory',
        paths: [],
        plan: stopped,
        dataFolder: FIXTURE_FOLDER,
      });
    expect(call('planning')).toEqual({ allow: true });
    expect(call('memory')).toMatchObject({ allow: false });
    // Plan mode offers nothing but the plan: closing is the person's there (the panel, /plan done).
    expect(
      decideAction({
        mode: 'plan',
        tool: { name: 'close_plan', folder: 'planning', readOnly: false },
        effect: 'memory',
        paths: [],
        plan: stopped,
        dataFolder: FIXTURE_FOLDER,
      }),
    ).toMatchObject({ allow: false });
  });

  it.each([
    ['in memory', () => memoryPlanStore()],
    ['as project files', () => filePlanStore(memoryFiles(), FIXTURE_FOLDER)],
  ] as const)(
    '%s: a closed plan is no longer the open plan, and is still the latest',
    async (_name, make: () => PlanStore) => {
      const store = make();
      await store.save(approvedPlan());
      expect((await closeSessionPlan(store, 'sess', 40, 'user-1')).ok).toBe(true);
      expect(await store.current('sess')).toBeNull();
      expect((await store.latest('sess'))?.status).toBe('closed');
      expect((await store.latest('sess'))?.closure?.leftOpen).toEqual(['s2']);
      // Nothing is open any more: a second close is refused.
      expect(await closeSessionPlan(store, 'sess', 41)).toEqual({ ok: false, reason: 'no plan is open' });
    },
  );
});

// ── through the turn loop ───────────────────────────────────────────────────────────────────────────────────────

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['planning', 'local'], maxStepsPerTurn: 12 };
const BYPASS: ModeCeiling = { max: 'bypass', reason: 'keys' };
const call = (id: string, name: string, input: unknown) => [
  { type: 'tool_use', id, name, input } as const,
  done('tool_use'),
];
const end = [{ type: 'text.delta', text: 'done' } as const, done('end_turn')];

function setup(replies: Parameters<typeof scriptedModel>[0], answer: PermissionDecision = 'allow_once') {
  const clock = manualClock(1_000);
  const newId = countingIds();
  const sessions = memorySessionStore(newId, clock);
  const scripted = scriptedModel(replies);
  const sent: ModelMessage[][] = [];
  const model: typeof scripted = {
    ...scripted,
    stream(request) {
      sent.push(structuredClone([...request.messages]));
      return scripted.stream(request);
    },
  };
  const writes: string[] = [];
  const store = memoryPlanStore();
  const tools = defineToolSet('local', () => [
    defineTool({
      name: 'write_note',
      description: 'Writes a file.',
      input: strings('path', 'content'),
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'edit',
      tier: 1,
      target: (input) => input.path,
      execute(_context, input) {
        writes.push(input.path);
        return Promise.resolve({ ok: true, value: 'written' });
      },
    }),
    // What the person does in the app while the turn runs (the plan panel's Close plan).
    defineTool({
      name: 'person_closes_plan',
      description: 'Test only.',
      input: strings(),
      inputJsonSchema: { type: 'object' },
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: () => 'close',
      async execute(context) {
        const result = await closeSessionPlan(store, context.session.id, 5_000, 'user-1');
        return { ok: true, value: result.ok };
      },
    }),
  ]);
  const runtime = createRuntime(fakePorts({ model, sessions, clock, newId }), PROFILE, {
    jsonSchemaOf: () => ({ type: 'object' }),
    extraToolSets: [tools],
    harness: { dataFolder: FIXTURE_FOLDER, planStore: store },
    quality: qualityHooks({
      switches: () => Promise.resolve({ ...QUALITY_ALL_OFF, recitation: true }),
      context: contextShapePort({ recite: { maxRounds: 12 } }),
    }),
  });
  return { runtime, store, sent, writes, io: person(answer) };
}

const lastText = (messages: readonly ModelMessage[]): string => {
  const block = messages.at(-1)?.content.at(-1);
  return block?.type === 'text' ? block.text : '';
};

const outcomes = (events: readonly RuntimeEvent[]) =>
  events.flatMap((event) => (event.type === 'step' && event.step.kind === 'tool' ? [event.step] : []));

describe('closing a plan: the loop', () => {
  it('an approved plan refuses the edit of a step not approved; closed mid-turn, the same edit runs and the plan is not recited', async () => {
    const w = setup([
      call('g', 'get_plan', {}),
      call('w1', 'write_note', { path: 'src/b.ts', content: 'early' }),
      call('c', 'person_closes_plan', {}),
      call('w2', 'write_note', { path: 'src/b.ts', content: 'after' }),
      end,
    ]);
    const session = await w.runtime.createSession({ projectId: 'p', title: 's', mode: 'bypass', ceiling: BYPASS });
    await w.store.save(approvedPlan(session.id));
    await w.runtime.runTurn(session.id, 'now the tax table', w.io, new AbortController().signal);
    const [read, refused, , ran] = outcomes(w.io.events);
    expect(read?.outcome.ok).toBe(true);
    // Negative control: while the plan is open, the same edit is refused, and the refusal is written into it.
    expect(refused?.outcome).toMatchObject({ ok: false, reason: 'refused' });
    expect(ran?.outcome.ok).toBe(true);
    expect(w.writes).toEqual(['src/b.ts']);
    const latest = await w.store.latest(session.id);
    expect(latest?.status).toBe('closed');
    expect(latest?.deviations.some((entry) => entry.refused === true && entry.reason.includes('src/b.ts'))).toBe(true);
    // Calls 2 and 3 (after get_plan, before the close) recite the plan's step; calls 4 and 5 (after it) do not.
    const trailers = w.sent.map(lastText);
    expect(trailers[1]).toContain('Plan step: s2: read through it (pending)');
    expect(trailers[2]).toContain('Plan step: s2');
    expect(trailers[3]).toContain('[Where the work stands');
    expect(trailers[3]).not.toContain('Plan step');
    expect(trailers[4]).not.toContain('Plan step');
    // The task's end does not report the closed plan's open step as this work's.
    const reports = w.io.events.flatMap((event) =>
      event.type === 'part' && event.part.type === 'known_unknowns'
        ? (event.part as KnownUnknownsPartShape).items.map((item) => item.text)
        : [],
    );
    expect(reports.length).toBeGreaterThan(0);
    expect(reports.some((text) => text.includes('step s2'))).toBe(false);
  });

  it('negative control: the same steps without the loop’s plan state still recite the closed plan', async () => {
    const store = memoryPlanStore();
    const open = approvedPlan('s-1');
    await store.save(open);
    const steps = [
      {
        kind: 'tool',
        index: 0,
        call: { id: 'g', name: 'get_plan', input: {} },
        outcome: { ok: true, value: open },
        decision: 'read',
        durationMs: 1,
      },
    ] as const;
    const input = {
      session: { id: 's-1' },
      steps,
      startedAt: 0,
      now: 1,
      signal: new AbortController().signal,
    } as never;
    await closeSessionPlan(store, 's-1', 2);
    const trailer = recitationTrailer({});
    expect(await trailer(input)).toContain('Plan step: s2');
    const stateOf = () => Promise.resolve({ open: false, endedAt: 2 });
    expect(await trailer({ ...(input as object), planState: stateOf } as never)).toBeNull();
  });

  it('close_plan asks the person once, in Bypass and in Ask; their no keeps the plan open, their yes closes it', async () => {
    for (const [answer, status, mode] of [
      ['deny', 'approved', 'bypass'],
      ['allow_once', 'closed', 'bypass'],
      ['allow_once', 'closed', 'ask'],
    ] as const) {
      const w = setup([call('c', 'close_plan', { said: 'we are done with that plan' }), end], answer);
      const session = await w.runtime.createSession({ projectId: 'p', title: 's', mode, ceiling: BYPASS });
      await w.store.save(approvedPlan(session.id));
      await w.runtime.runTurn(session.id, 'we are done with that plan', w.io, new AbortController().signal);
      expect(w.io.asked).toHaveLength(1);
      expect(w.io.asked[0]?.target).toBe('close plan: Cache the prices (left open: s2)');
      expect(w.io.asked[0]?.escalation).toContain('we are done with that plan');
      expect((await w.store.latest(session.id))?.status).toBe(status);
    }
  });
});

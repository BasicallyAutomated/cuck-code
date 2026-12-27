/**
 * A2.6's proof: subagents through the real runtime (`createRuntime`, the loop, the gate) over fake ports.
 *  - a subagent's mode is never above its parent's, at every depth;
 *  - it stops at its budget (steps, money — its own cap and its parent's remaining — and wall time);
 *  - its spend rolls up: each call lands under its own ledger context, whose `sessionId` is its parent, and a
 *    member's spend is its subtree's;
 *  - six nested subagents run with the concurrency cap honoured, and with the cap off they all run at once (the
 *    negative control: the cap is what holds them);
 *  - a question surfaces in the parent, labelled with who asked; a lane gets its own worktree, and none without git.
 */
import { describe, expect, it } from 'vitest';
import { manualClock } from '../testing/index.ts';
import { defineTool, defineToolSet, type StandardSchemaV1 } from '../tools/types.ts';
import { callTool, fixture, lastResult, say, spec, type Behaviour } from './fixture.test-support.ts';

/** Every session starts one child (up to `depth`), waits for it, then ends. The root starts the first. */
function chain(depth: number): Behaviour {
  return (call, request, session) => {
    const level = session.title === 'root' ? 0 : Number(session.title.slice(1));
    if (level >= depth) return say(`leaf L${String(level)}`);
    if (call === 1) return callTool('start_subagent', { role: 'explorer', title: `L${String(level + 1)}`, task: 'go' });
    if (call === 2) {
      const started = lastResult(request) as { subagentId: string };
      return callTool('wait_for_subagent', { subagentId: started.subagentId }, 'wait');
    }
    return say(`done L${String(level)}`);
  };
}

/** The root starts `count` children side by side; each runs a tool that holds it until the test lets go. */
function fan(count: number): Behaviour {
  return (call, _request, session) => {
    if (session.title !== 'root') return call === 1 ? callTool('hold', {}) : say('child done');
    if (call <= count) {
      return callTool('start_subagent', { role: 'coder', title: `C${String(call)}`, task: 'work' }, `s${String(call)}`);
    }
    return say('all started');
  };
}

/** A `tests`-folder tool that waits until `release()`. */
function holding() {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const input: StandardSchemaV1 = {
    '~standard': { version: 1, vendor: 'test', validate: (value) => ({ value }) },
  };
  const set = defineToolSet('tests', () => [
    defineTool<StandardSchemaV1, string>({
      name: 'hold',
      description: 'holds until released',
      input,
      inputJsonSchema: {},
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: () => 'hold',
      execute: async () => {
        await gate;
        return { ok: true, value: 'released' };
      },
    }),
  ]);
  return {
    set,
    release: () => {
      release();
    },
  };
}

/** Runs the fan with this cap and returns the most that ran at once (every child still finishes). */
async function fanPeak(limit: number | null): Promise<number> {
  const hold = holding();
  const f = await fixture({ behaviour: fan(6), limit, toolSets: [hold.set] });
  await f.runRoot('go');
  await new Promise((resolve) => setTimeout(resolve, 20));
  const peak = f.crew.snapshot().peak;
  hold.release();
  const outcomes = await Promise.all(
    f.crew.snapshot().members.map((member) => f.crew.wait(f.root.id, member.id, new AbortController().signal)),
  );
  expect(outcomes.map((outcome) => outcome.status)).toEqual(Array<string>(6).fill('done'));
  return peak;
}

describe('subagents (A2.6)', () => {
  it('never runs above its parent’s mode, at any depth', async () => {
    const f = await fixture({ behaviour: () => say('ok'), limit: null, rootMode: 'acceptEdits' });
    const a = await f.crew.start({ parentSessionId: f.root.id, spec: spec({ mode: 'bypass' }) });
    const b = await f.crew.start({ parentSessionId: a.subagentId, spec: spec({ mode: 'auto' }) });
    const c = await f.crew.start({ parentSessionId: b.subagentId, spec: spec({ mode: 'plan' }) });
    await Promise.all([a.outcome, b.outcome, c.outcome]);
    const modes = f.crew.snapshot().members.map((member) => member.mode);
    expect(modes).toEqual(['acceptEdits', 'acceptEdits', 'plan']);
    expect((await f.sessions.getSession(b.subagentId))?.mode).toBe('acceptEdits');
  });

  it('stops at its step budget', async () => {
    const f = await fixture({ behaviour: () => callTool('no_such_tool', {}), limit: null });
    const a = await f.crew.start({
      parentSessionId: f.root.id,
      spec: spec({ budget: { maxCostUsd: null, maxSteps: 3, maxWallMs: null } }),
    });
    const outcome = await a.outcome;
    expect(outcome).toMatchObject({ status: 'stopped', stopCause: 'budget.steps' });
    expect(f.meter.callsBy(a.subagentId)).toBe(3);
  });

  it('stops at its money budget, and a child with no cap of its own draws on its parent’s remaining', async () => {
    const f = await fixture({ behaviour: () => callTool('no_such_tool', {}), limit: null, price: () => 0.4 });
    const a = await f.crew.start({
      parentSessionId: f.root.id,
      spec: spec({ budget: { maxCostUsd: 1, maxSteps: null, maxWallMs: null } }),
    });
    expect(await a.outcome).toMatchObject({ status: 'stopped', stopCause: 'budget.cost' });
    expect(f.meter.callsBy(a.subagentId)).toBe(3); // 0.4, 0.8, 1.2: the fourth call is refused

    const g = await fixture({ behaviour: () => callTool('no_such_tool', {}), limit: null, price: () => 0.25 });
    const parent = await g.crew.start({
      parentSessionId: g.root.id,
      spec: spec({ budget: { maxCostUsd: 1, maxSteps: 1, maxWallMs: null } }),
    });
    await parent.outcome; // spent 0.25, 0.75 left
    const child = await g.crew.start({ parentSessionId: parent.subagentId, spec: spec() });
    expect(await child.outcome).toMatchObject({ status: 'stopped', stopCause: 'budget.cost' });
    expect(g.meter.callsBy(child.subagentId)).toBe(3); // 0.25 + 0.75 = the parent's 1.00
  });

  it('stops at its wall-time budget', async () => {
    const clock = manualClock();
    const f = await fixture({ behaviour: () => callTool('no_such_tool', {}), limit: null, clock, delayMs: 2 });
    const a = await f.crew.start({
      parentSessionId: f.root.id,
      spec: spec({ budget: { maxCostUsd: null, maxSteps: null, maxWallMs: 5_000 } }),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    clock.advance(5_000);
    expect(await a.outcome).toMatchObject({ status: 'stopped', stopCause: 'budget.time' });
  });

  it('rolls spend up to the parent’s ledger context and the crew', async () => {
    const f = await fixture({ behaviour: chain(2), limit: null, price: () => 0.1 });
    const turn = await f.runRoot('start');
    expect(turn.status).toBe('done');
    const [l1, l2] = f.crew.snapshot().members;
    if (l1 === undefined || l2 === undefined) throw new Error('expected two subagents');
    // L1: three calls (start, wait, end); L2: one (a leaf).
    const contexts = f.meter.records.filter((record) => record.sessionId !== f.root.id).map((record) => record.context);
    expect(contexts).toContainEqual({ kind: 'subagent', projectId: 'p1', sessionId: f.root.id, subagentId: l1.id });
    expect(contexts).toContainEqual({ kind: 'subagent', projectId: 'p1', sessionId: l1.id, subagentId: l2.id });
    expect(l2.costUsd).toBeCloseTo(0.1);
    expect(l1.ownCostUsd).toBeCloseTo(0.3);
    expect(l1.costUsd).toBeCloseTo(0.4);
    expect(f.crew.snapshot().costUsd).toBeCloseTo(0.4);
  });

  it('runs six nested subagents with the cap honoured, and never deadlocks below the cap', async () => {
    const f = await fixture({ behaviour: chain(6), limit: 2, delayMs: 3 });
    expect((await f.runRoot('start')).status).toBe('done');
    const state = f.crew.snapshot();
    expect(state.members.map((member) => member.depth)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(state.members.every((member) => member.status === 'done')).toBe(true);
    expect(state.peak).toBeLessThanOrEqual(2);
  });

  it('holds six side-by-side subagents to the cap; with the cap off they all run at once (negative control)', async () => {
    expect(await fanPeak(3)).toBe(3);
    expect(await fanPeak(null)).toBe(6);
  });

  it('surfaces a subagent’s question in the parent, labelled with who asked', async () => {
    const seen: string[] = [];
    const f = await fixture({
      behaviour: (call) => (call === 1 ? callTool('edit_for_test', { path: 'src/a.ts' }) : say('written')),
      limit: null,
      answer: (by, request) => {
        seen.push(`${by.title}:${request.tool}:${request.target}`);
        return Promise.resolve('allow_once');
      },
    });
    const a = await f.crew.start({ parentSessionId: f.root.id, spec: spec({ title: 'Edits', mode: 'ask' }) });
    expect(await a.outcome).toMatchObject({ status: 'done', summary: 'written' });
    expect(seen).toEqual(['Edits:edit_for_test:src/a.ts']);
  });

  it('gives a lane its own worktree, and refuses one without the git service', async () => {
    const f = await fixture({ behaviour: () => say('ok'), limit: null });
    const lane = { laneId: 'lane-1', branch: 'cc/sub-1' };
    const a = await f.crew.start({ parentSessionId: f.root.id, spec: spec({ lane }), base: 'main' });
    expect((await a.outcome).worktree).toEqual({ path: '/trees/cc/sub-1', branch: 'cc/sub-1', head: 'abc1234' });
    expect(f.worktrees).toEqual([{ branch: 'cc/sub-1', base: 'main' }]);

    const g = await fixture({ behaviour: () => say('ok'), limit: null, git: false });
    await expect(g.crew.start({ parentSessionId: g.root.id, spec: spec({ lane }) })).rejects.toThrow(/git service/);
  });

  it('stops a subagent’s own subagents with it', async () => {
    const f = await fixture({ behaviour: () => callTool('no_such_tool', {}), limit: null, delayMs: 2 });
    const a = await f.crew.start({ parentSessionId: f.root.id, spec: spec() });
    const b = await f.crew.start({ parentSessionId: a.subagentId, spec: spec() });
    f.crew.stop(a.subagentId);
    expect(await a.outcome).toMatchObject({ status: 'stopped', stopCause: 'stopped' });
    expect(await b.outcome).toMatchObject({ status: 'stopped', stopCause: 'parent_stopped' });
  });

  it('refuses a higher tier without a reason (start_subagent’s input)', async () => {
    const f = await fixture({
      behaviour: (call, request, session) =>
        session.title === 'root' && call === 1
          ? callTool('start_subagent', { role: 'coder', title: 'x', task: 'y', tier: { tier: 'strong', reason: '' } })
          : session.title === 'root'
            ? say(JSON.stringify(lastResult(request)))
            : say('ok'),
      limit: null,
    });
    const turn = await f.runRoot('go');
    const last = turn.steps.at(-1);
    expect(last?.kind === 'model' ? last.text : '').toContain('a higher tier needs a reason');
    expect(f.crew.snapshot().members).toHaveLength(0);
  });
});

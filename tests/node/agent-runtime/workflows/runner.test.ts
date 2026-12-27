/**
 * The workflow runner (A4g.1, A4g.2, A4g.6) over REAL passes: each pass is a child Node process running the driver
 * and the script, as a sandbox exec would. The model, the checks and the person are fakes that record what ran.
 */
import { describe, expect, it } from 'vitest';
import { DRIVER_SOURCE, runWorkflow, type RunOptions, type WorkflowRun } from '@cuckcode/agent-runtime/workflows';
import {
  DRIVER_WITHOUT_MAX,
  fakePortsFor,
  inProcessHost,
  localProcessHost,
  signal,
  type FakeOptions,
} from './hosts.ts';

const local = (host: { kind: string }) => host.kind === 'local-process';

function run(
  script: string,
  fake: FakeOptions = {},
  extra: Partial<RunOptions> = {},
  rig = fakePortsFor(localProcessHost(), fake),
) {
  return runWorkflow(rig.ports, {
    scope: 'wf-test',
    script,
    now: 1_700_000_000_000,
    seed: 7,
    signal,
    acceptCodeHost: local,
    ...extra,
  }).then((result: WorkflowRun) => ({ result, ...rig }));
}

const NEVER_UNTIL = `export default async function (wf) {
  return wf.repeatUntil('fix', { max: 3, until: (r) => r.ok }, async (round, w) => {
    await w.agent('patch', { prompt: 'patch round ' + round, tier: 'standard' });
    return w.verify('tests', ['node', '--test']);
  });
}`;

describe('workflow runner', () => {
  it('a repeat-until loop stops at its maximum rounds (A4g.1)', async () => {
    const { result, recorded } = await run(NEVER_UNTIL);
    expect(result.status).toBe('done');
    expect(result.result).toMatchObject({ rounds: 3, stopped: 'max-rounds' });
    expect(recorded.agent.map((a) => a.key)).toEqual(['fix#0/patch', 'fix#1/patch', 'fix#2/patch']);
    expect(recorded.verify).toHaveLength(3);
    expect(result.loops).toContainEqual(expect.objectContaining({ id: 'fix', rounds: 3, stopped: 'max-rounds' }));
  });

  it('the host refuses a round past the max even when the driver in the sandbox ignores it', async () => {
    expect(DRIVER_WITHOUT_MAX).not.toBe(DRIVER_SOURCE);
    const { result, recorded } = await run(NEVER_UNTIL, {}, { driver: DRIVER_WITHOUT_MAX });
    expect(result.status).toBe('refused');
    expect(result.refusal?.code).toBe('loop-over-max');
    expect(recorded.agent).toHaveLength(3);
  });

  it('stops when the condition holds', async () => {
    const { result, recorded } = await run(NEVER_UNTIL, { exit: (need) => (need.path[0]?.round === 1 ? 0 : 1) });
    expect(result.result).toMatchObject({ rounds: 2, stopped: 'condition' });
    expect(recorded.agent).toHaveLength(2);
  });

  it('an edited workflow re-runs only the steps whose inputs changed (A4g.2)', async () => {
    const script = (b: string) => `export default async function (wf) {
      const a = await wf.agent('a', { prompt: 'first', tier: 'fast' });
      const b = await wf.agent('b', { prompt: '${b}', tier: 'standard' });
      const c = await wf.agent('c', { prompt: 'use ' + b.text, tier: 'standard' });
      return [a.text, b.text, c.text];
    }`;
    const rig = fakePortsFor(localProcessHost());
    const first = await run(script('second'), {}, {}, rig);
    expect(first.result.status).toBe('done');
    expect(rig.recorded.agent.map((a) => a.key)).toEqual(['a', 'b', 'c']);
    rig.recorded.agent.length = 0;
    const again = await run(script('second'), {}, {}, rig);
    expect(rig.recorded.agent).toEqual([]);
    expect(again.result.steps.every((step) => step.outcome === 'cached')).toBe(true);
    const edited = await run(script('second, edited'), {}, {}, rig);
    expect(rig.recorded.agent.map((a) => a.key)).toEqual(['b', 'c']);
    expect(edited.result.steps.find((step) => step.key === 'a')?.outcome).toBe('cached');
    expect(edited.result.result).toEqual([
      'answer: first',
      'answer: second, edited',
      'answer: use answer: second, edited',
    ]);
  });

  it('refuses a local process unless told, and the default accepts only a sandbox', async () => {
    const rig = fakePortsFor(localProcessHost());
    const refused = await runWorkflow(rig.ports, { scope: 's', script: NEVER_UNTIL, now: 0, seed: 1, signal });
    expect(refused.refusal?.code).toBe('not-a-sandbox');
    expect(refused.passes).toBe(0);
    const inProcess = fakePortsFor(inProcessHost());
    const alsoRefused = await runWorkflow(inProcess.ports, {
      scope: 's',
      script: NEVER_UNTIL,
      now: 0,
      seed: 1,
      signal,
    });
    expect(alsoRefused.refusal?.code).toBe('not-a-sandbox');
    expect(inProcess.recorded.agent).toEqual([]);
  });

  it('a step must name a tier or a difficulty; Frontier in a loop needs a reason (A4g.6)', async () => {
    const noTier = await run(`export default async (wf) => wf.agent('x', { prompt: 'p' })`);
    expect(noTier.result.refusal?.code).toBe('no-tier');
    const loop = (reason: string) => `export default async (wf) => wf.forEach('files', ['a', 'b'], {}, (f, i, w) =>
      w.agent('fix', { prompt: f, tier: 'frontier'${reason} }))`;
    const bare = await run(loop(''));
    expect(bare.result.refusal?.code).toBe('frontier-in-loop');
    expect(bare.recorded.agent).toEqual([]);
    const reasoned = await run(loop(", reason: 'Strong failed twice on these two files'"));
    expect(reasoned.result.status).toBe('done');
    expect(reasoned.recorded.agent.map((a) => a.tier)).toEqual(['frontier', 'frontier']);
    const outside = await run(`export default async (wf) => wf.agent('plan', { prompt: 'p', difficulty: 'frontier' })`);
    expect(outside.result.status).toBe('done');
    const many = await run(
      `export default async (wf) => { for (let i = 0; i < 5; i++) await wf.agent('f' + i, { prompt: 'p', tier: 'frontier' }); }`,
    );
    expect(many.result.refusal?.code).toBe('frontier-budget');
    expect(many.recorded.agent).toHaveLength(3);
  });

  it('converge: stops after two quiet rounds, and flags a loop that never settles as stuck', async () => {
    const settles = await run(`export default async (wf) => wf.converge('c', { max: 6 }, async (round, w) =>
      (await w.agent('s', { prompt: 'r' + Math.min(round, 1), tier: 'fast' })).text)`);
    expect(settles.result.result).toMatchObject({ stopped: 'converged', rounds: 4 });
    expect(settles.recorded.events.some((event) => event.type === 'loop.stuck')).toBe(false);
    const never = await run(`export default async (wf) => wf.converge('c', { max: 3 }, async (round, w) =>
      (await w.agent('s', { prompt: 'r' + round, tier: 'fast' })).text)`);
    expect(never.result.result).toMatchObject({ stopped: 'max-rounds', rounds: 3 });
    expect(never.recorded.events).toContainEqual(expect.objectContaining({ type: 'loop.stuck' }));
  });

  it('for each, parallel, pipeline, every and askHuman', async () => {
    const script = `export default async function (wf) {
      const each = await wf.forEach('items', ['x', 'y', 'z'], { concurrency: 3 }, (item, i, w) => w.agent('do', { prompt: item, tier: 'fast' }));
      const both = await wf.parallel([() => wf.agent('l', { prompt: 'left', tier: 'fast' }), () => wf.agent('r', { prompt: 'right', tier: 'fast' })]);
      const piped = await wf.pipeline([(v) => v + 1, (v) => v * 10], 1);
      const ticks = await wf.every('poll', { intervalMs: 5000, max: 3 }, (round) => round);
      const ok = await wf.askHuman('go', 'Ship it?', { choices: ['yes', 'no'] });
      return { each: each.map((e) => e.text), both: both.map((b) => b.text), piped, ticks: ticks.rounds, ok: ok.answer };
    }`;
    const waiting = await run(script);
    expect(waiting.result.status).toBe('waiting');
    expect(waiting.recorded.asked).toEqual(['go']);
    const answered = await run(script, { answer: () => 'yes' });
    expect(answered.result.result).toEqual({
      each: ['answer: x', 'answer: y', 'answer: z'],
      both: ['answer: left', 'answer: right'],
      piped: 20,
      ticks: 3,
      ok: 'yes',
    });
    expect(answered.recorded.waited).toEqual([5000, 5000]);
  });

  it('two steps with one key fail the run; a script that throws fails it', async () => {
    const twice = await run(
      `export default async (wf) => { await wf.agent('a', { prompt: 'p', tier: 'fast' }); await wf.agent('a', { prompt: 'q', tier: 'fast' }); }`,
    );
    expect(twice.result.status).toBe('failed');
    expect(twice.result.error).toContain('two steps share the key a');
    const throws = await run(`export default async () => { throw new Error('boom'); }`);
    expect(throws.result.status).toBe('failed');
    expect(throws.result.error).toContain('boom');
  });
});

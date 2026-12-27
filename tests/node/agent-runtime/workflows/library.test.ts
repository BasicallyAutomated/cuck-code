/**
 * The library's pure pieces (A4g.11, A4g.12, A4g.4, A4g.5): a description checked against its script, the diff a fork
 * shows, placement policies, harness setups and limits, kits' mutators and verdicts, and the runner's calls, outputs
 * and harness limits over REAL child-process passes.
 */
import { describe, expect, it } from 'vitest';
import { harnessProblem, taskSetup, type HarnessSpec } from '@cuckcode/agent-runtime/harnesses';
import {
  checkDescription,
  EMPTY_HOW,
  filesProgram,
  kitMutator,
  kitPath,
  kitProblem,
  kitVerdict,
  lineDiff,
  placeJob,
  runFlags,
  runWorkflow,
  scriptOutline,
  type HowItWorks,
  type PlacementPolicy,
  type RunOptions,
  type WorkflowKit,
} from '@cuckcode/agent-runtime/workflows';
import { fakePortsFor, localProcessHost, signal } from './hosts.ts';

const SCRIPT = `export default async function (wf) {
  const a = await wf.agent('plan', { prompt: 'p', tier: 'fast' });
  await wf.forEach('files', ['x'], {}, (file, i, w) => w.verify('tests', ['true']));
  await wf.askHuman('approve', 'ok?');
  await wf.output('artifact', 1);
  return a;
}`;

const how = (over: Partial<HowItWorks>): HowItWorks => ({
  ...EMPTY_HOW,
  summary: 'It plans, checks and asks.',
  ...over,
});

describe('the description checked against the script (A4g.11)', () => {
  it('reads the script’s steps without running it', () => {
    const outline = scriptOutline(SCRIPT);
    expect([...outline.steps.entries()]).toEqual([
      ['plan', 'agent'],
      ['files', 'for-each'],
      ['tests', 'verify'],
      ['approve', 'ask'],
      ['out.artifact', 'output'],
    ]);
    expect(outline.dynamic).toBe(false);
    expect(scriptOutline('export default (wf) => wf.agent(`s${1}`, {})').dynamic).toBe(true);
  });

  it('flags a step the script does not have, a fan-out that is not one and an unknown wait', () => {
    const flags = checkDescription(
      how({
        steps: [
          { id: 'plan', says: '' },
          { id: 'lint', says: '' },
        ],
        fansOut: ['plan'],
        waitsOn: ['approve', 'build:artifact'],
      }),
      scriptOutline(SCRIPT),
      [],
    );
    expect(flags.map((flag) => `${flag.code}:${flag.id ?? ''}`)).toEqual([
      'unknown-step:lint',
      'not-a-fan-out:plan',
      'unknown-wait:build:artifact',
      'undescribed-step:files',
      'undescribed-step:tests',
      'undescribed-step:out.artifact',
    ]);
  });

  it('a true description raises nothing but the steps it leaves out', () => {
    const flags = checkDescription(
      how({
        steps: ['plan', 'tests', 'out.artifact'].map((id) => ({ id, says: id })),
        fansOut: ['files'],
        waitsOn: ['approve', 'build:artifact'],
      }),
      scriptOutline(SCRIPT),
      ['build:artifact'],
    );
    expect(flags).toEqual([]);
  });

  it('after a run, a step the description never mentions is flagged', () => {
    const flags = runFlags(how({ steps: [{ id: 'plan', says: '' }] }), [
      { key: 'plan', kind: 'agent', tier: 'fast', outcome: 'ran', ms: 1 },
      { key: 'files#0/sneaky', kind: 'agent', tier: 'fast', outcome: 'ran', ms: 1 },
    ]);
    expect(flags.map((flag) => flag.id)).toEqual(['sneaky']);
  });
});

describe('the diff a fork shows (A4g.11)', () => {
  it('shows exactly the changed line', () => {
    const diff = lineDiff('a\nb\nc\nd', 'a\nB\nc\nd\ne');
    expect(diff.lines.filter((line) => line.op !== 'same')).toEqual([
      { op: 'del', text: 'b' },
      { op: 'add', text: 'B' },
      { op: 'add', text: 'e' },
    ]);
    expect([diff.added, diff.removed]).toEqual([2, 1]);
    expect(lineDiff('same', 'same').lines).toEqual([{ op: 'same', text: 'same' }]);
  });
});

describe('placement policies (A4g.12)', () => {
  const policy: PlacementPolicy = {
    name: 'p',
    version: 1,
    rules: [
      { kind: 'verify', steps: ['win-*'], machine: 'windows-1' },
      { kind: 'pass', steps: [], machine: 'linux-1' },
    ],
    fallback: 'linux-2',
  };
  it('places each job by the first rule that matches, else the fallback, else the project’s own', () => {
    expect(placeJob(policy, { kind: 'verify', stepId: 'win-tests' })).toEqual({ machine: 'windows-1', rule: 0 });
    expect(placeJob(policy, { kind: 'pass', stepId: null })).toEqual({ machine: 'linux-1', rule: 1 });
    expect(placeJob(policy, { kind: 'verify', stepId: 'tests' })).toEqual({ machine: 'linux-2', rule: null });
    expect(placeJob(null, { kind: 'verify', stepId: 'tests' })).toEqual({ machine: null, rule: null });
  });
});

const SPEC: HarnessSpec = {
  instructions: 'Fix it.',
  roles: [{ name: 'fixer', instructions: 'Read first.' }],
  tools: { allow: ['fs.*', 'test.run'], deny: ['fs.delete'] },
  tiers: { allowed: ['fast', 'standard'], default: 'standard' },
  mode: { default: 'ask', max: 'acceptEdits' },
  hooks: ['lint'],
  verifier: [],
  loop: { maxRounds: 2, convergence: 'two-quiet' },
  budget: { maxCostUsd: 2, maxWallMinutes: null, maxAgentSteps: 3, maxFrontierSteps: 0 },
  done: { definitionVersion: null, criteria: [] },
};

describe('harnesses (A4g.4)', () => {
  it('limits a task’s tools (deny wins), mode, tier and budget', () => {
    const setup = taskSetup(SPEC, {
      tools: ['fs.read', 'fs.delete', 'shell.run', 'test.run'],
      mode: 'bypass',
      tier: 'frontier',
      maxCostUsd: 10,
      maxWallMinutes: 5,
    });
    expect(setup.tools).toEqual(['fs.read', 'test.run']);
    expect(setup.withheld).toEqual(['fs.delete', 'shell.run']);
    expect([setup.mode, setup.modeLowered, setup.tier]).toEqual(['acceptEdits', true, 'standard']);
    expect([setup.budget.maxCostUsd, setup.budget.maxWallMinutes]).toEqual([2, 5]);
    expect(setup.instructions).toBe('Fix it.\n\nfixer: Read first.');
    expect(taskSetup(SPEC, { tools: [], mode: null, tier: 'fast', maxCostUsd: null, maxWallMinutes: null }).mode).toBe(
      'ask',
    );
  });

  it('refuses a spec that contradicts itself', () => {
    expect(harnessProblem(SPEC)).toBeNull();
    expect(harnessProblem({ ...SPEC, tiers: { allowed: ['fast'], default: 'strong' } })).not.toBeNull();
    expect(harnessProblem({ ...SPEC, mode: { default: 'bypass', max: 'ask' } })).not.toBeNull();
    expect(harnessProblem({ ...SPEC, tiers: { allowed: ['frontier'], default: 'frontier' } })).not.toBeNull();
  });
});

const KIT: WorkflowKit = {
  files: [
    { path: 'subject.mjs', content: 'export const f = (x) => x.toUpperCase();\n' },
    { path: 'check.mjs', content: 'import { f } from "./subject.mjs";\n' },
  ],
  subject: 'subject.mjs',
  check: 'check.mjs',
  planted: [{ id: 'lower', find: 'toUpperCase', replace: 'toLowerCase' }],
};

describe('kits (A4g.5)', () => {
  it('checks a kit’s shape', () => {
    expect(kitProblem(KIT)).toBeNull();
    expect(kitProblem({ ...KIT, check: 'nope.mjs' })).not.toBeNull();
    expect(kitProblem({ ...KIT, planted: [{ id: 'x', find: 'absent', replace: 'y' }] })).not.toBeNull();
    expect(kitProblem({ ...KIT, files: [...KIT.files, { path: '../escape', content: '' }] })).not.toBeNull();
  });

  it('plants the agent’s mutants first, then the verifier’s own', () => {
    const subject = { path: kitPath('subject.mjs'), content: KIT.files[0]?.content ?? '', lines: null };
    const mutants = kitMutator(KIT, 3)([subject], 10);
    expect(mutants[0]).toMatchObject({ id: 'planted:lower', operator: 'planted' });
    expect(mutants[0]?.content).toContain('toLowerCase');
  });

  it('refuses a kit that missed a planted mutant, and proves one that caught them all', () => {
    const surviving = [
      { id: 'planted:lower', path: 'x', line: 1, operator: 'planted', caught: false, caughtBy: null, timedOut: false },
    ];
    const missed = kitVerdict(KIT, { planted: 2, caught: 1, surviving, provesNothing: [], skipped: null }, null);
    expect(missed).toMatchObject({ proven: false, missed: ['lower'] });
    expect(kitVerdict(KIT, { planted: 2, caught: 2, surviving: [], provesNothing: [], skipped: null }, null)).toEqual({
      proven: true,
    });
    expect(
      kitVerdict(KIT, { planted: 0, caught: 0, surviving: [], provesNothing: [], skipped: { reason: 'red' } }, 'red')
        .proven,
    ).toBe(false);
  });

  it('writes files through argv chunks only', () => {
    const argv = filesProgram('/tmp/workflow-kit', KIT.files);
    expect(argv.slice(0, 2)).toEqual(['node', '-e']);
    expect(argv.slice(3).every((chunk) => chunk.length <= 48 * 1024)).toBe(true);
  });
});

describe('the runner: calls, outputs and harness limits (A4g.12, A4g.4)', () => {
  const run = (script: string, extra: Partial<RunOptions>) => {
    const rig = fakePortsFor(localProcessHost());
    const outputs: string[] = [];
    const ports = {
      ...rig.ports,
      call: (need: { workflow: string }) =>
        Promise.resolve({ runId: 'child', status: 'done' as const, result: need.workflow }),
      output: (need: { name: string }) => {
        outputs.push(need.name);
        return Promise.resolve({ outputId: 'o1', started: 1 });
      },
    };
    return runWorkflow(ports, {
      scope: 'wf',
      script,
      now: 1,
      seed: 1,
      signal,
      acceptCodeHost: (host) => host.kind === 'local-process',
      ...extra,
    }).then((result) => ({ result, outputs, rig }));
  };

  it('runs a declared call and publishes a declared output; refuses undeclared ones', async () => {
    const script = `export default async function (wf) {
      const child = await wf.call('c', 'other', { n: 1 });
      await wf.output('done', { ok: true });
      return child.result;
    }`;
    const ok = await run(script, { declared: { calls: ['other'], outputs: ['done'] } });
    expect(ok.result.status).toBe('done');
    expect(ok.result.result).toBe('other');
    expect(ok.outputs).toEqual(['done']);
    const noCall = await run(script, { declared: { calls: [], outputs: ['done'] } });
    expect(noCall.result.refusal?.code).toBe('undeclared-call');
    const noOutput = await run(script, { declared: { calls: ['other'], outputs: [] } });
    expect(noOutput.result.refusal?.code).toBe('undeclared-output');
    expect(noOutput.outputs).toEqual([]);
  });

  it('a harness’s limits refuse a loop past its rounds, a tier it does not allow and too many agent steps', async () => {
    const loop = `export default (wf) => wf.repeatUntil('r', { max: 3, until: () => false }, (i, w) => w.agent('a', { prompt: 'x' + i, tier: 'fast' }))`;
    const limits = { allowedTiers: ['fast' as const], loopCeiling: 2, maxAgentSteps: 2 };
    expect((await run(loop, { limits })).result.refusal?.code).toBe('loop-over-harness');
    const strong = `export default (wf) => wf.agent('s', { prompt: 'x', tier: 'strong' })`;
    expect((await run(strong, { limits })).result.refusal?.code).toBe('tier-not-allowed');
    const many = `export default async (wf) => { for (const id of ['a', 'b', 'c']) await wf.agent(id, { prompt: id, tier: 'fast' }); }`;
    const over = await run(many, { limits });
    expect(over.result.refusal?.code).toBe('agent-step-budget');
    expect(over.rig.recorded.agent).toHaveLength(2);
    expect((await run(many, { limits: { ...limits, maxAgentSteps: null } })).result.status).toBe('done');
  });
});

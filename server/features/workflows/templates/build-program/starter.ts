/**
 * The "Build Program" starter (A4g.13): a new project that runs the Build Program asks only for three things — the
 * plan, the repos and the machines — and gets the step tool (./bp), the config those answers make, the plan, a
 * ledger to fill, and the placement for its machines. Everything else is the template's default, each default a rule
 * with its reason (./rules.ts, docs/design/BUILD-PROGRAM.md).
 */
import { readFileSync } from 'node:fs';
import { DEFAULT_TEST_POLICY, workingPolicyText, type TestPolicy } from '@cuckcode/agent-runtime';
import type { PlacementPolicy } from '@cuckcode/agent-runtime/workflows';
import type { Starter, StarterFile } from '../../../starters/types.ts';
import { CONFIG_PATH, parseConfig, type BuildProgramConfig } from './bp/config.ts';
import { BUILD_PROGRAM_DISPATCH, type DispatchMachine } from './dispatch.ts';

/** The three questions, by copy key (src/copy/<locale>/buildProgram.ts). */
export const BUILD_PROGRAM_QUESTIONS = [
  { id: 'plan', label: 'buildProgram.starter.plan.label', help: 'buildProgram.starter.plan.help', kind: 'text' },
  { id: 'repos', label: 'buildProgram.starter.repos.label', help: 'buildProgram.starter.repos.help', kind: 'list' },
  {
    id: 'machines',
    label: 'buildProgram.starter.machines.label',
    help: 'buildProgram.starter.machines.help',
    kind: 'list',
  },
] as const;

export interface BuildProgramAnswers {
  /** The owner's plan, as written. */
  readonly plan: string;
  /** Each repo the program builds: its name, and its integration branch when not `integ-w1`. */
  readonly repos: readonly { readonly name: string; readonly integration?: string; readonly base?: string }[];
  /** The machines it may use, by fleet id: what they can do, how many jobs at once, their notes. */
  readonly machines: readonly {
    readonly id: string;
    readonly caps: readonly string[];
    readonly slots: number;
    readonly notes?: readonly string[];
    readonly owner?: { readonly presentSlots: number };
    /** Its memory-pressure line (PSI `full avg10`, percent); default 5, where the lead's own gate waits. */
    readonly pressureMax?: number;
  }[];
  /** The project's working policy (A4g.14); default speed first. */
  readonly testPolicy?: TestPolicy;
}

export type AnswerProblem = 'no_plan' | 'no_repo' | 'no_machine' | 'no_integration_machine' | 'bad_repo_name';

export function answerProblems(answers: BuildProgramAnswers): readonly AnswerProblem[] {
  const problems: AnswerProblem[] = [];
  if (answers.plan.trim() === '') problems.push('no_plan');
  if (answers.repos.length === 0) problems.push('no_repo');
  if (answers.repos.some((repo) => !/^[A-Za-z0-9._-]{1,64}$/.test(repo.name))) problems.push('bad_repo_name');
  if (answers.machines.length === 0) problems.push('no_machine');
  else if (!answers.machines.some((machine) => machine.caps.includes('integration')))
    problems.push('no_integration_machine');
  return problems;
}

export const BP_FILES = [
  'config.ts',
  'git.ts',
  'ledger.ts',
  'checks.ts',
  'lanes.ts',
  'merge.ts',
  'gate.ts',
  'process.ts',
  'main.ts',
];

/** Where the starter puts the working policy's words; the config's `testPolicy` makes the merge check follow them. */
export const WORKING_POLICY_PATH = '.build-program/WORKING-POLICY.md';

/** The step tool's files, exactly as this template ships them. */
export const stepToolFiles = (): readonly StarterFile[] =>
  BP_FILES.map((name) => ({
    path: `.build-program/bp/${name}`,
    content: readFileSync(new URL(`./bp/${name}`, import.meta.url), 'utf8'),
  }));

const LEDGER = `# Ledger

The whole scope: one line per deliverable, each with an id, a wave and a named proof. The plan's first sweep fills
it; only the owner moves Intake items onto it.

### W1

## Intake
`;

/** The config one repo gets from the answers (checks and the lane agent are the project's to fill in). */
export function configFor(
  repo: BuildProgramAnswers['repos'][number],
  testPolicy: TestPolicy = DEFAULT_TEST_POLICY,
): BuildProgramConfig {
  return parseConfig({
    plan: 'PLAN.md',
    ledger: 'LEDGER.md',
    wave: 'W1',
    integration: repo.integration ?? 'integ-w1',
    base: repo.base ?? 'main',
    moveBase: false,
    preflight: true,
    laneAgent: ['cuck', 'lane'],
    database: null,
    fragments: null,
    integratorOwned: ['LEDGER.md'],
    checks: [],
    mergeCheck: { kind: 'declared-inputs' },
    gate: { shards: [] },
    linesPerLane: 3,
    testPolicy,
    softBarrier: 2,
    measureBeforeChange: true,
  });
}

/**
 * The project's A4g.12 placement policy (static, by step): the integration steps on the machine that holds the
 * integration branch. Lane and gate jobs are the dispatcher's (./dispatch.ts), which picks among the rest live.
 */
export function placementFor(answers: BuildProgramAnswers): PlacementPolicy {
  const integration = answers.machines.find((machine) => machine.caps.includes('integration'))?.id ?? null;
  return {
    name: BUILD_PROGRAM_DISPATCH.name,
    version: 1,
    rules:
      integration === null
        ? []
        : [
            {
              kind: 'verify',
              steps: ['plan', 'sweep', 'merge', 'next-base', 'gate-plan', 'close', 'measure'],
              machine: integration,
            },
          ],
    fallback: null,
  };
}

/** Start nothing new on a machine whose PSI `full avg10` is over 5% (8 slots passed a free-memory gate and swapped). */
export const DEFAULT_PRESSURE_MAX = 5;

export function machinesFor(answers: BuildProgramAnswers): readonly DispatchMachine[] {
  return answers.machines.map((machine) => ({
    id: machine.id,
    slots: Math.max(1, machine.slots),
    caps: machine.caps,
    notes: machine.notes ?? [],
    owner: machine.owner ?? null,
    quietLoad: null,
    pressureMax: machine.pressureMax ?? DEFAULT_PRESSURE_MAX,
  }));
}

/** The starter for these answers: a hub starter (kind project) whose files are the program, ready to run. */
export function buildProgramStarter(answers: BuildProgramAnswers): Starter {
  const repo = answers.repos[0] ?? { name: 'repo' };
  const policy = answers.testPolicy ?? DEFAULT_TEST_POLICY;
  const files: StarterFile[] = [
    ...stepToolFiles(),
    // The working policy, from its one source (@cuckcode/agent-runtime): the same words every session starts with.
    { path: WORKING_POLICY_PATH, content: `${workingPolicyText(policy)}\n` },
    // Plain Node runs the step tool's .ts files as ES modules (type stripping), wherever the project's own type is.
    { path: '.build-program/package.json', content: '{ "type": "module" }\n' },
    { path: CONFIG_PATH, content: `${JSON.stringify(configFor(repo, policy), null, 2)}\n` },
    {
      path: '.build-program/machines.json',
      content: `${JSON.stringify({ policy: BUILD_PROGRAM_DISPATCH, machines: machinesFor(answers) }, null, 2)}\n`,
    },
    { path: '.build-program/repos.json', content: `${JSON.stringify(answers.repos, null, 2)}\n` },
    { path: 'PLAN.md', content: answers.plan.endsWith('\n') ? answers.plan : `${answers.plan}\n` },
    { path: 'LEDGER.md', content: LEDGER },
  ];
  return {
    id: 'build-program',
    level: 'hub',
    kind: 'project',
    orgId: null,
    ownerUserId: null,
    title: 'Build Program',
    description:
      'Build a planned project in parallel lanes, merged in batches behind one gate: asks for the plan, the repos and the machines.',
    instructions:
      'This project runs the Build Program workflow (docs/design/BUILD-PROGRAM.md). The ledger is the whole scope; ' +
      'lanes work in their own worktrees and fix their reds in pre-flight; only the integrator edits LEDGER.md. ' +
      `Testing follows ${WORKING_POLICY_PATH} (the config's testPolicy).\n`,
    files,
    tags: ['workflow', 'build-program', 'lanes', 'merge-queue'],
  };
}

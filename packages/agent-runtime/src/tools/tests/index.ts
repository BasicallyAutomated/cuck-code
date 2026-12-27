/**
 * The `tests` folder (A2.22): `run_tests` starts a background run on a snapshot of the session's tree and answers
 * at once with a job id; `get_test_job` reads it. The result also arrives by itself at the next step boundary. Over
 * the host's test-job service (server/features/test-runs), attached as `TESTS`.
 *
 * What a run selects by default follows the project's working policy (A4g.14, ../../policy/working-policy.ts): the
 * caller names the step it is at (`change`, `merge`, `gate`) and `testSelection` decides targeted or full, so a
 * model that never read the policy still runs what it says. An explicit `targeted` overrides it, and the answer says
 * so.
 */
import {
  DEFAULT_TEST_POLICY,
  TEST_STEPS,
  testSelection,
  type TestPolicy,
  type TestSelection,
  type TestStep,
} from '../../policy/working-policy.ts';
import { SCHEMA_VENDOR } from '../../types.ts';
import { defineTool, defineToolSet, type AgentToolResult, type StandardSchemaV1 } from '../types.ts';
import { hostExtension, hostExtensionOf, objectInput } from '../agents/extension.ts';
import type { RunnerOutputPort } from './output.ts';
import { shapeTestJob } from './run.ts';

export interface TestJobListing {
  readonly id: string;
  readonly status: string;
  /** The commit it ran against (a snapshot of the tree when the run started). */
  readonly snapshot: string;
  /** The lane moved past that commit: the result is about older code. */
  readonly stale: boolean;
  /** Answered from the cache: this exact tree and command were tested already. */
  readonly cached: boolean;
  readonly summary: {
    readonly total: number;
    readonly passed: number;
    readonly failed: number;
    readonly skipped: number;
  } | null;
  /** The test files a targeted run picked (null: all of them). */
  readonly files: readonly string[] | null;
  /** Why the selection is what it is, when it is not plainly the changed files' tests (every test, or none). */
  readonly note?: string | null;
  readonly waitingFor: string | null;
  /** The tail of the runner's output, once it finished. */
  readonly output: string | null;
  /** Why this selection ran: the step, the project's policy, and whether the caller overrode it (A4g.14). */
  readonly selection?: TestSelection & { readonly overridden: boolean };
  /**
   * Runner output on (switch `runnerOutput`, ./run.ts): for a finished job with long output, one line saying how it
   * went, its `ERROR <reason>` lines, and the file holding all the output the host kept (`output` is then its head
   * and tail).
   */
  readonly summaryLine?: string;
  readonly errors?: readonly string[];
  readonly log?: string | null;
}

export interface TestsToolPort {
  start(
    sessionId: string,
    options: { readonly targeted: boolean },
  ): Promise<{ readonly ok: true; readonly job: TestJobListing } | { readonly ok: false; readonly reason: string }>;
  get(sessionId: string, jobId: string): Promise<TestJobListing | null>;
  /** The project's working policy (its `testPolicy` setting); absent: the default, speed first. */
  policy?(sessionId: string): Promise<TestPolicy>;
  /**
   * The runner-output port a host carries with its tests (lane HYGIENE, ./output.ts): a host attaches it as
   * `RUNNER_OUTPUT` beside `TESTS`, so `run_command` reads it too. Absent: output is never shaped.
   */
  readonly output?: RunnerOutputPort;
}

export const TESTS = hostExtension<TestsToolPort>('tests');

interface RunTestsInput {
  readonly step?: TestStep;
  readonly targeted?: boolean;
}

const STEP_DESCRIPTION =
  'Where you are: `change` (while changing code, the default), `merge` or `gate`. The project’s working policy picks the selection for it.';
const TARGETED_DESCRIPTION =
  'Overrides the policy: true runs only the tests that reach what changed since the lane’s base, false the whole suite. Leave it out to follow the policy.';

/** `{ step?, targeted? }`: a step is one of TEST_STEPS (the builder in ../agents/extension.ts has no enums). */
const runInput: { readonly schema: StandardSchemaV1<RunTestsInput>; readonly json: Readonly<Record<string, unknown>> } =
  {
    schema: {
      '~standard': {
        version: 1,
        vendor: SCHEMA_VENDOR,
        validate(value: unknown) {
          if (typeof value !== 'object' || value === null || Array.isArray(value))
            return { issues: [{ message: 'expected an object' }] };
          const record = value as Readonly<Record<string, unknown>>;
          for (const key of Object.keys(record))
            if (key !== 'step' && key !== 'targeted') return { issues: [{ message: `unknown field ${key}` }] };
          const { step, targeted } = record;
          if (step !== undefined && !(TEST_STEPS as readonly unknown[]).includes(step))
            return { issues: [{ message: `step: one of ${TEST_STEPS.join(', ')}`, path: ['step'] }] };
          if (targeted !== undefined && typeof targeted !== 'boolean')
            return { issues: [{ message: 'targeted: true or false', path: ['targeted'] }] };
          return {
            value: {
              ...(step === undefined ? {} : { step: step as TestStep }),
              ...(targeted === undefined ? {} : { targeted }),
            },
          };
        },
      },
    },
    json: {
      type: 'object',
      properties: {
        step: { type: 'string', enum: TEST_STEPS, description: STEP_DESCRIPTION },
        targeted: { type: 'boolean', description: TARGETED_DESCRIPTION },
      },
      additionalProperties: false,
    },
  };
const getInput = objectInput({ jobId: { type: 'string', max: 100, description: 'The id run_tests answered.' } }, [
  'jobId',
]);

export const toolset = defineToolSet('tests', (context) => {
  const port = hostExtensionOf(context.ports, TESTS);
  if (port === null) return [];
  return [
    defineTool({
      name: 'run_tests',
      description:
        'Starts the project’s tests in the BACKGROUND on a snapshot of your tree and answers at once with a job id: keep working, the result arrives by itself at your next step ("3 of 212 failed on 4f2a…"). It runs where there is room (it may wait for a machine). Say the step you are at (`change`, `merge`, `gate`): the project’s working policy picks what runs (speed first: your changes’ tests while changing and at a merge, the full suite at the gate; thorough: the full suite at merges too). An unchanged tree is never tested twice (the answer says cached). A result is stale once your lane moved past the commit it tested.',
      input: runInput.schema,
      inputJsonSchema: runInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 1,
      target: (args) =>
        args.targeted === false
          ? 'tests (full suite)'
          : args.targeted === true
            ? 'tests (targeted)'
            : `tests (${args.step ?? 'change'} step)`,
      async execute(run, args): Promise<AgentToolResult<TestJobListing>> {
        const step: TestStep = args.step ?? 'change';
        const policy = (await port.policy?.(run.session.id).catch(() => DEFAULT_TEST_POLICY)) ?? DEFAULT_TEST_POLICY;
        const selected = testSelection(policy, step);
        const targeted = args.targeted ?? selected.targeted;
        const started = await port.start(run.session.id, { targeted });
        if (!started.ok) return { ok: false, reason: 'refused', message: started.reason };
        const job = await shapeTestJob(run.ports, run.session, started.job);
        const asked = { ...selected, targeted, overridden: args.targeted !== undefined };
        // Asked for the changed files' tests but running every one: the answer says so, and why, never "targeted".
        const selection =
          targeted && job.files === null
            ? {
                ...asked,
                targeted: false,
                why: job.note ?? 'every test runs: the tests the change affects could not be told',
              }
            : asked;
        return { ok: true, value: { ...job, selection } };
      },
    }),
    defineTool({
      name: 'get_test_job',
      description:
        'Reads a background test job by the id run_tests gave: queued (and what it waits for), running, passed, failed or error, the commit it tested, whether that is stale, whether it was cached, the counts and the end of the output. Only your own session’s jobs.',
      input: getInput.schema,
      inputJsonSchema: getInput.json,
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: (args) => `test job ${args.jobId}`,
      async execute(run, args): Promise<AgentToolResult<TestJobListing>> {
        const job = await port.get(run.session.id, args.jobId);
        return job === null
          ? { ok: false, reason: 'gap', message: 'no such test job in this session' }
          : { ok: true, value: await shapeTestJob(run.ports, run.session, job) };
      },
    }),
  ];
});

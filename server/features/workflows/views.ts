/** A stored run as the contract shows it, and a finished run as it is stored (A4g.2). */
import type { WorkflowRun } from '@cuckcode/agent-runtime/workflows';
import type { CodeWorkflowQuestion, CodeWorkflowRun } from '../../../src/api/contract/index.ts';
import type { WorkflowTables } from './repo.ts';

type RunRow = Pick<
  WorkflowTables['code_workflow_runs'],
  'workflow_id' | 'version' | 'status' | 'detail' | 'started_at' | 'finished_at'
> & { readonly id: string };

/** What a run adds beside the runner's record (A4g.11, A4g.12, A4g.4, A4g.5, A4g.7). */
export interface RunExtras {
  readonly placements: NonNullable<CodeWorkflowRun['placements']>;
  readonly descriptionFlags: NonNullable<CodeWorkflowRun['descriptionFlags']>;
  readonly started: NonNullable<CodeWorkflowRun['started']>;
  readonly trigger: CodeWorkflowRun['trigger'] | null;
  readonly kit: CodeWorkflowRun['kit'] | null;
  readonly harness: CodeWorkflowRun['harness'] | null;
  readonly supervisor: CodeWorkflowRun['supervisor'] | null;
}

/** What a run row's `detail` holds (runs stored before A4g.11 have no extras). */
export interface RunDetail extends Partial<RunExtras> {
  readonly refusal: CodeWorkflowRun['refusal'];
  readonly error: string | null;
  readonly steps: CodeWorkflowRun['steps'];
  readonly loops: CodeWorkflowRun['loops'];
  readonly questions: readonly CodeWorkflowQuestion[];
  readonly result: string | null;
}

const MAX_RESULT = 64 * 1024;
const MAX_ERROR = 4000;

/** The run's detail, bounded for storage and the contract. */
export function detailOf(
  run: WorkflowRun,
  questions: readonly CodeWorkflowQuestion[],
  extras: RunExtras | null = null,
): RunDetail {
  const result = run.result === null || run.result === undefined ? null : JSON.stringify(run.result);
  return {
    refusal:
      run.refusal === null
        ? null
        : { code: run.refusal.code, stepKey: run.refusal.stepKey, detail: run.refusal.detail.slice(0, 2000) },
    error: run.error === null ? null : run.error.slice(0, MAX_ERROR),
    steps: run.steps.slice(0, 5000).map((step) => ({
      key: step.key,
      kind: step.kind,
      tier: step.tier,
      outcome: step.outcome,
      ms: step.ms,
    })),
    loops: run.loops.slice(0, 1000).map((loop) => ({
      loop: loop.loop,
      id: loop.id,
      rounds: loop.rounds,
      max: loop.max,
      stopped: loop.stopped,
      stuck: loop.stuck,
    })),
    questions,
    result: result === null ? null : result.length > MAX_RESULT ? null : result,
    ...(extras === null
      ? {}
      : {
          ...extras,
          placements: extras.placements.slice(0, 5000),
          descriptionFlags: extras.descriptionFlags.slice(0, 200),
          started: extras.started.slice(0, 100),
        }),
  };
}

export function runView(row: RunRow): CodeWorkflowRun {
  const detail = row.detail as RunDetail;
  return {
    id: row.id,
    workflowId: row.workflow_id,
    version: row.version,
    status: row.status,
    refusal: detail.refusal,
    error: detail.error,
    steps: detail.steps,
    loops: detail.loops,
    questions: detail.questions,
    result: detail.result,
    startedAt: row.started_at.toISOString(),
    finishedAt: row.finished_at.toISOString(),
    placements: detail.placements ?? [],
    descriptionFlags: detail.descriptionFlags ?? [],
    started: detail.started ?? [],
    trigger: detail.trigger ?? null,
    kit: detail.kit ?? null,
    harness: detail.harness ?? null,
    supervisor: detail.supervisor ?? null,
  };
}

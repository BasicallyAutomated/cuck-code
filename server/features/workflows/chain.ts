/**
 * Chained workflows (A4g.12): a workflow CALLS another (`wf.call(id, name, args)`: the other runs as a child and the
 * call answers how it ended) or WAITS ON another's named output — declared in its version's chain
 * (`waitsOn: [{ workflow, output }]`), never polled. When a run publishes an output (`wf.output(name, value)`), the
 * output is recorded and every workflow of the project whose LATEST version waits on it is started at once, with the
 * output as its arguments (`{ trigger: { workflow, output, value } }`) and the output on its run as its trigger. The
 * publish IS the start: nothing checks for the output on a timer.
 *
 * Calls and starts are bounded by depth (a chain of chains stops at MAX_CHAIN_DEPTH), so two workflows waiting on
 * each other cannot start each other for ever. A started run is in-process today (`startedRuns` holds it until it
 * ends); a durable start through the jobs queue is an Intake item.
 */
import type { OutputNeed, OutputStepResult } from '@cuckcode/agent-runtime/workflows';
import type { Kysely } from 'kysely';
import type { CodeWorkflowRun, CodeWorkflowStarted, CodeWorkflowTrigger } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import type { WorkflowDb } from './repo.ts';
import { chainOf } from './service.ts';

export const MAX_CHAIN_DEPTH = 4;

/** The rules a publish follows (the verifier's mutant matches a waiting workflow on the workflow alone). */
export interface ChainRules {
  readonly matchOutputName: boolean;
}
export const CHAIN_RULES: ChainRules = { matchOutputName: true };

/** Started runs still going, by run id (a proof awaits one; the server keeps them for the process's life). */
const started = new WeakMap<AppServices, Map<string, Promise<CodeWorkflowRun>>>();

export function startedRuns(services: AppServices): Map<string, Promise<CodeWorkflowRun>> {
  let map = started.get(services);
  if (map === undefined) {
    map = new Map();
    started.set(services, map);
  }
  return map;
}

/** The project's workflows whose latest version waits on `workflow`'s output `output`. */
export async function waitingOn(
  wdb: WorkflowDb,
  projectId: string,
  workflow: string,
  output: string,
  rules: ChainRules = CHAIN_RULES,
): Promise<readonly { readonly id: string; readonly name: string }[]> {
  const rows = await wdb
    .selectFrom('code_workflows as w')
    .innerJoin('code_workflow_versions as v', (join) =>
      join.onRef('v.workflow_id', '=', 'w.id').onRef('v.version', '=', 'w.latest_version'),
    )
    .select(['w.id', 'w.name', 'v.chain'])
    .where('w.project_id', '=', projectId)
    .orderBy('w.name')
    .execute();
  return rows
    .filter((row) =>
      chainOf(row.chain).waitsOn.some(
        (wait) => wait.workflow === workflow && (!rules.matchOutputName || wait.output === output),
      ),
    )
    .map((row) => ({ id: row.id, name: row.name }));
}

export interface PublishContext {
  readonly services: AppServices;
  readonly as: <T>(fn: (db: Kysely<CoreTables>, wdb: WorkflowDb) => Promise<T>) => Promise<T>;
  readonly projectId: string;
  readonly workflow: { readonly id: string; readonly name: string };
  readonly runId: string;
  readonly depth: number;
  readonly rules: ChainRules;
  /** Starts one waiting workflow's run (the run module's runSaved, with the trigger). */
  readonly start: (
    workflowId: string,
    runId: string,
    trigger: CodeWorkflowTrigger,
    value: unknown,
  ) => Promise<CodeWorkflowRun>;
  /** Filled with every run this publish started. */
  readonly startedList: CodeWorkflowStarted[];
}

/** Records an output and starts every workflow waiting on it (at once; nothing polls). */
export async function publishOutput(context: PublishContext, need: OutputNeed): Promise<OutputStepResult> {
  const { services, as, workflow } = context;
  const { outputId, waiting } = await as(async (_db, wdb) => {
    const row = await wdb
      .insertInto('code_workflow_outputs')
      .values({
        workflow_id: workflow.id,
        run_id: context.runId,
        name: need.name,
        value: JSON.stringify(need.value),
        published_at: services.now(),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return {
      outputId: row.id,
      waiting: await waitingOn(wdb, context.projectId, workflow.name, need.name, context.rules),
    };
  });
  if (context.depth >= MAX_CHAIN_DEPTH) {
    services.log.warn(
      { workflowId: workflow.id, output: need.name },
      'workflow: an output past the chain depth started nothing',
    );
    return { outputId, started: 0 };
  }
  const runs = startedRuns(services);
  for (const target of waiting) {
    const runId = crypto.randomUUID();
    const trigger: CodeWorkflowTrigger = {
      workflowId: workflow.id,
      workflowName: workflow.name,
      output: need.name,
      outputId,
    };
    const promise = context.start(target.id, runId, trigger, need.value);
    runs.set(runId, promise);
    promise
      .catch((error: unknown) => {
        services.log.warn({ err: error, workflowId: target.id, runId }, 'workflow: a chained run failed to start');
      })
      .finally(() => {
        // Kept a minute after it ends, so whoever started it can still read it.
        setTimeout(() => runs.delete(runId), 60_000).unref();
      });
    context.startedList.push({ workflowId: target.id, workflowName: target.name, runId, output: need.name });
  }
  return { outputId, started: waiting.length };
}

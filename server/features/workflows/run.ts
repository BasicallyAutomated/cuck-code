/**
 * Running a saved workflow (A4g.2, A4g.6): the version's script, pass by pass, in a SANDBOX (./code-host.ts) through
 * the deterministic runner (@cuckcode/agent-runtime/workflows), with the ports filled here:
 *
 *  - agent steps: one model call through the session hosting's model port (billed to the pooled account, on the
 *    ledger as an `automationRun`), at the tier the step named (a difficulty maps to its tier);
 *  - checks: an exec in a sandbox;
 *  - questions: `code_workflow_questions` (the run is `waiting` until a person answers; run it again to go on);
 *  - waits (`every()`): inline, up to MAX_INLINE_WAIT_MS;
 *  - the step cache: `code_workflow_step_cache`, one per workflow, written as each step completes (each write its own
 *    short transaction, so a run that fails halfway keeps what it finished).
 *
 * And since A4g.11/A4g.12/A4g.4/A4g.5/A4g.7:
 *
 *  - PLACEMENT: the version names a placement policy (./placement.ts); each pass and each check runs on the machine
 *    it chooses (a sandbox on that runner), and the run records where each job ran;
 *  - CHAINS (./chain.ts): `call()` runs another declared workflow as a child; `output()` publishes a declared output
 *    and starts every workflow waiting on it; a run started by an output records it as its trigger;
 *  - a HARNESS the run picks (../harnesses) limits its tiers, loop rounds, agent steps and Frontier steps;
 *  - the workflow's proven KIT (./kits.ts) is written into each sandbox it checks in, and removed after;
 *  - the steps the run took are checked against the version's description (descriptionFlags);
 *  - a converge loop that did not converge is handed to the SUPERVISOR (../supervisor/workflow-loops.ts), which
 *    flags it and holds the workflow: its next run is refused until the person deals with the inbox item.
 *
 * The request holds no transaction while the run goes on: every read and write is its own tenant transaction.
 */
import { randomUUID } from 'node:crypto';
import type { ModelPort } from '@cuckcode/agent-runtime';
import { workflowLimits } from '@cuckcode/agent-runtime/harnesses';
import {
  KIT_DIR,
  onlySandboxes,
  placeJob,
  runFlags,
  runWorkflow,
  type PlacementPolicy,
  type RunOptions,
  type StepResult,
  type WorkflowCodeHost,
  type WorkflowEvent,
  type WorkflowKit,
  type WorkflowPorts,
} from '@cuckcode/agent-runtime/workflows';
import type { Kysely } from 'kysely';
import type {
  CodeWorkflowPlacement,
  CodeWorkflowQuestion,
  CodeWorkflowRun,
  CodeWorkflowStarted,
  CodeWorkflowTrigger,
  RunCodeWorkflowRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { conflict, HttpError, notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { activeHarness } from '../harnesses/service.ts';
import type { OpenProject } from '../code/workspace.ts';
import { hostingOf } from '../sessions/hosting.ts';
import { superviseStuckLoops, workflowHold } from '../supervisor/workflow-loops.ts';
import { CHAIN_RULES, MAX_CHAIN_DEPTH, publishOutput, type ChainRules } from './chain.ts';
import { sandboxSide, type SandboxSide } from './code-host.ts';
import { provenKit, writeKit } from './kits.ts';
import { latestPolicy } from './placement.ts';
import { workflowsDb, type WorkflowDb } from './repo.ts';
import { chainOf, howOf, projectFor, versionSource, workflowRow } from './service.ts';
import { detailOf, runView, type RunDetail, type RunExtras } from './views.ts';

export const MAX_INLINE_WAIT_MS = 10 * 60_000;
const SYSTEM =
  'You are one step of a workflow. Do exactly what the prompt asks and answer with the result only: no preamble.';

export interface RunDeps {
  /** Where the code and the checks run on a machine (null: the project's own); the verifier swaps in its hosts. */
  readonly side?: (services: AppServices, project: OpenProject, machine: string | null) => SandboxSide;
  readonly model?: ModelPort;
  /** Which code hosts the runner accepts (default: sandboxes only). The verifier's mutant says yes to all. */
  readonly acceptCodeHost?: (host: WorkflowCodeHost) => boolean;
  /** The driver program, the cache key and the tier rule (the verifier's mutants). */
  readonly driver?: string;
  readonly cacheKey?: RunOptions['cacheKey'];
  readonly tierRule?: RunOptions['tierRule'];
  readonly onEvent?: (event: WorkflowEvent) => void;
  /** A4g.12: the run's id (a started run's is chosen by the publish), its trigger and how deep in a chain it is. */
  readonly runId?: string | undefined;
  readonly trigger?: CodeWorkflowTrigger | undefined;
  readonly depth?: number;
  /** The verifier's mutants: a publish that ignores the output's name, placement or the harness ignored, no kit. */
  readonly chainRules?: ChainRules;
  readonly followPlacement?: boolean;
  readonly applyHarness?: boolean;
  readonly useKit?: boolean;
}

const seedOf = (workflowId: string): number => Number.parseInt(workflowId.replaceAll('-', '').slice(0, 8), 16) >>> 0;

function argsOf(text: string | undefined): unknown {
  if (text === undefined || text === '') return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError('validation', 'The arguments are not JSON.');
  }
}

async function modelStep(model: ModelPort, request: Parameters<ModelPort['stream']>[0]) {
  let text = '';
  let modelId = '';
  let tier = request.tier?.tier ?? 'standard';
  for await (const event of model.stream(request)) {
    if (event.type === 'text.delta') text += event.text;
    if (event.type === 'done') {
      modelId = event.modelId;
      tier = event.tier ?? tier;
    }
  }
  return { text, tier, modelId };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('cancelled'));
    });
  });
}

/** One side per machine for the run, opened as each is first needed; the kit written once into each that checks. */
function sidesFor(services: AppServices, project: OpenProject, deps: RunDeps, kit: WorkflowKit | null) {
  const open = deps.side ?? sandboxSide;
  const sides = new Map<string, SandboxSide>();
  const kitted = new Map<string, Promise<void>>();
  const side = (machine: string | null): SandboxSide => {
    const key = machine ?? '';
    let found = sides.get(key);
    if (found === undefined) {
      found = open(services, project, machine);
      sides.set(key, found);
    }
    return found;
  };
  return {
    side,
    machineOf: (machine: string | null): string => side(machine).machine ?? machine ?? 'default',
    async withKit(machine: string | null): Promise<SandboxSide> {
      const chosen = side(machine);
      if (kit === null) return chosen;
      const key = machine ?? '';
      let ready = kitted.get(key);
      if (ready === undefined) {
        ready = writeKit(chosen, kit);
        kitted.set(key, ready);
      }
      await ready;
      return chosen;
    },
    /** Removes the kit from every sandbox it was written to (a kit is the workflow's, not the sandbox's). */
    async cleanUp(): Promise<void> {
      for (const key of kitted.keys()) {
        const exec = sides.get(key)?.exec;
        if (exec !== undefined) await exec(['rm', '-rf', KIT_DIR], '/work', 30).catch(() => undefined);
      }
      for (const opened of sides.values()) opened.dispose?.();
    },
  };
}

const keyOf = (path: readonly { readonly id: string; readonly round: number }[], id: string): string =>
  [...path.map((segment) => `${segment.id}#${String(segment.round)}`), id].join('/');

export async function runSaved(
  services: AppServices,
  principal: Principal,
  projectId: string,
  workflowId: string,
  body: RunCodeWorkflowRequest,
  deps: RunDeps = {},
): Promise<CodeWorkflowRun> {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const as = <T>(fn: (db: Kysely<CoreTables>, wdb: WorkflowDb) => Promise<T>): Promise<T> =>
    withTenant(services.db, tenant, (trx) => fn(trx, workflowsDb(trx)));
  const loaded = await as(async (db, wdb) => {
    const opened = await projectFor(db, services, principal, projectId, 'work');
    const found = await workflowRow(wdb, opened.id, workflowId);
    const wanted = body.version ?? found.latest_version;
    const script = await versionSource(wdb, found.id, wanted);
    const extras = await wdb
      .selectFrom('code_workflow_versions')
      .select(['how', 'chain', 'placement'])
      .where('workflow_id', '=', found.id)
      .where('version', '=', wanted)
      .executeTakeFirstOrThrow();
    const policy: PlacementPolicy | null =
      extras.placement === null || deps.followPlacement === false
        ? null
        : await latestPolicy(wdb, opened.id, extras.placement);
    const harness =
      body.harness === undefined || body.harness === '' ? null : await activeHarness(wdb, opened.id, body.harness);
    const kit = deps.useKit === false ? null : await provenKit(wdb, found.id);
    // Reused: an earlier run already checked against this very kit (the next batch, not the first).
    const earlier =
      kit === null
        ? []
        : await wdb
            .selectFrom('code_workflow_runs')
            .select('detail')
            .where('workflow_id', '=', found.id)
            .orderBy('started_at', 'desc')
            .limit(50)
            .execute();
    const reused = earlier.some((prior) => (prior.detail as RunDetail | null)?.kit?.sha === kit?.sha);
    return {
      project: opened,
      row: found,
      source: script.source,
      version: wanted,
      extras,
      policy,
      harness,
      kit,
      reused,
    };
  });
  const { project, row, source, version, policy, harness, kit, reused } = loaded;
  if ((await workflowHold(services, row.id)) !== null)
    throw conflict(
      'The supervisor holds this workflow: a loop did not converge. Look at the item in your inbox first.',
    );
  const depth = deps.depth ?? 0;
  const args = argsOf(body.args);
  const model = deps.model ?? hostingOf(services).model(principal);
  const runId = deps.runId ?? randomUUID();
  const startedAt = services.now();
  const signal = new AbortController().signal;
  const sides = sidesFor(services, project, deps, kit?.kit ?? null);
  const placements: CodeWorkflowPlacement[] = [];
  const startedList: CodeWorkflowStarted[] = [];
  const chain = chainOf(loaded.extras.chain);
  const passMachine = placeJob(policy, { kind: 'pass', stepId: null }).machine;
  const passSide = sides.side(passMachine);
  placements.push({ key: 'pass', kind: 'pass', machine: sides.machineOf(passMachine) });
  const limits = harness === null || deps.applyHarness === false ? null : workflowLimits(harness.spec);
  const childDeps = (extra: Partial<RunDeps>): RunDeps => ({ ...deps, runId: undefined, trigger: undefined, ...extra });
  const ports: WorkflowPorts = {
    code: passSide.code,
    cache: {
      get: (key) =>
        as(async (_db, wdb) => {
          const hit = await wdb
            .selectFrom('code_workflow_step_cache')
            .select('result')
            .where('workflow_id', '=', row.id)
            .where('cache_key', '=', key)
            .executeTakeFirst();
          return hit === undefined ? null : (hit.result as StepResult);
        }),
      put: (key, result) =>
        as(async (_db, wdb) => {
          await wdb
            .insertInto('code_workflow_step_cache')
            .values({ workflow_id: row.id, cache_key: key, result: JSON.stringify(result), created_at: services.now() })
            .onConflict((oc) => oc.columns(['workflow_id', 'cache_key']).doNothing())
            .execute();
        }),
    },
    agent: (need, tier, stepSignal) =>
      modelStep(model, {
        ledger: { kind: 'automationRun', projectId: project.id, runId },
        tier: { tier, reason: need.reason },
        modelId: null,
        system: need.system ?? SYSTEM,
        messages: [{ role: 'user', content: [{ type: 'text', text: need.prompt }] }],
        tools: [],
        signal: stepSignal,
      }),
    verify: async (need, stepSignal) => {
      const machine = placeJob(policy, { kind: 'verify', stepId: need.id }).machine;
      const side = await sides.withKit(machine);
      placements.push({ key: keyOf(need.path, need.id), kind: 'verify', machine: sides.machineOf(machine) });
      return side.verify(need, stepSignal);
    },
    ask: (need, key) =>
      as(async (_db, wdb) => {
        const asked = await wdb
          .selectFrom('code_workflow_questions')
          .select(['question', 'answer'])
          .where('workflow_id', '=', row.id)
          .where('step_key', '=', key)
          .executeTakeFirst();
        if (asked?.question === need.question && asked.answer !== null) return { answer: asked.answer };
        await wdb
          .insertInto('code_workflow_questions')
          .values({
            workflow_id: row.id,
            step_key: key,
            question: need.question,
            choices: JSON.stringify(need.choices),
            answer: null,
            answered_by: null,
            created_at: services.now(),
          })
          .onConflict((oc) =>
            oc
              .columns(['workflow_id', 'step_key'])
              .doUpdateSet({ question: need.question, choices: JSON.stringify(need.choices), answer: null }),
          )
          .execute();
        return null;
      }),
    wait: (ms, stepSignal) => {
      if (ms > MAX_INLINE_WAIT_MS)
        return Promise.reject(new Error('a wait over 10 minutes needs a scheduled run, which is not built yet'));
      return sleep(ms, stepSignal);
    },
    call: async (need) => {
      if (depth + 1 >= MAX_CHAIN_DEPTH) throw new Error(`a chain of calls is at most ${String(MAX_CHAIN_DEPTH)} deep`);
      const target = await as((_db, wdb) =>
        wdb
          .selectFrom('code_workflows')
          .select('id')
          .where('project_id', '=', project.id)
          .where('name', '=', need.workflow)
          .executeTakeFirst(),
      );
      if (target === undefined) throw new Error(`this project has no workflow called ${need.workflow}`);
      const child = await runSaved(
        services,
        principal,
        project.id,
        target.id,
        { args: JSON.stringify(need.args) },
        childDeps({ depth: depth + 1 }),
      );
      return {
        runId: child.id,
        status: child.status,
        result: child.result === null ? null : (JSON.parse(child.result) as unknown),
      };
    },
    output: (need) =>
      publishOutput(
        {
          services,
          as,
          projectId: project.id,
          workflow: { id: row.id, name: row.name },
          runId,
          depth,
          rules: deps.chainRules ?? CHAIN_RULES,
          startedList,
          start: (targetId, startedRunId, trigger, value) =>
            runSaved(
              services,
              principal,
              project.id,
              targetId,
              { args: JSON.stringify({ trigger: { workflow: trigger.workflowName, output: trigger.output, value } }) },
              childDeps({ runId: startedRunId, trigger, depth: depth + 1 }),
            ),
        },
        need,
      ),
    onEvent: (event) => {
      if (event.type === 'loop.stuck') {
        services.log.warn(
          { workflowId: row.id, runId, loop: event.loop.id },
          'workflow: a converge loop did not converge',
        );
      }
      deps.onEvent?.(event);
    },
  };
  let run;
  try {
    run = await runWorkflow(ports, {
      scope: row.id,
      script: source,
      args,
      now: startedAt.getTime(),
      seed: seedOf(row.id),
      signal,
      acceptCodeHost: deps.acceptCodeHost ?? onlySandboxes,
      declared: { calls: chain.calls, outputs: chain.outputs },
      ...(limits === null ? {} : { limits, frontierCap: limits.frontierCap }),
      ...(deps.driver === undefined ? {} : { driver: deps.driver }),
      ...(deps.cacheKey === undefined ? {} : { cacheKey: deps.cacheKey }),
      ...(deps.tierRule === undefined ? {} : { tierRule: deps.tierRule }),
    });
  } finally {
    await sides.cleanUp();
  }
  const stuck = run.loops.filter((loop) => loop.stuck);
  const flagged =
    stuck.length === 0
      ? null
      : await superviseStuckLoops(services, {
          owner: tenant,
          projectId: project.id,
          workflowId: row.id,
          workflowName: row.name,
          runId,
          loops: stuck.map((loop) => ({ id: loop.id, rounds: loop.rounds, max: loop.max })),
        });
  const extras: RunExtras = {
    placements,
    descriptionFlags: runFlags(howOf(loaded.extras.how), run.steps),
    started: startedList,
    trigger: deps.trigger ?? null,
    kit: kit === null ? null : { version: kit.version, sha: kit.sha, reused },
    harness: harness === null ? null : { name: harness.name, version: harness.version },
    supervisor: flagged === null ? null : { signal: flagged.signal.kind, attentionId: flagged.attentionId },
  };
  return as(async (_db, wdb) => {
    const waiting = await wdb
      .selectFrom('code_workflow_questions')
      .select(['step_key', 'question', 'choices'])
      .where('workflow_id', '=', row.id)
      .where('answer', 'is', null)
      .execute();
    const questions: CodeWorkflowQuestion[] = waiting.map((question) => ({
      stepKey: question.step_key,
      question: question.question,
      choices: Array.isArray(question.choices) ? (question.choices as string[]) : [],
    }));
    const detail = detailOf(run, questions, extras);
    const stored = {
      id: runId,
      workflow_id: row.id,
      version,
      status: run.status,
      detail: JSON.stringify(detail),
      started_by: principal.userId,
      started_at: startedAt,
      finished_at: services.now(),
      trigger_output_id: deps.trigger?.outputId ?? null,
    };
    await wdb.insertInto('code_workflow_runs').values(stored).execute();
    return runView({ ...stored, detail });
  });
}

/** One stored run of a workflow, or not_found (a started run read back by whoever started it). */
export async function storedRun(wdb: WorkflowDb, workflowId: string, runId: string): Promise<CodeWorkflowRun> {
  const row = await wdb
    .selectFrom('code_workflow_runs')
    .selectAll()
    .where('workflow_id', '=', workflowId)
    .where('id', '=', runId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('That run');
  return runView(row);
}

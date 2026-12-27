/**
 * The `planning` folder (A2.24, A2.25, A2.29): the plan and its bookkeeping, the repo map's two questions, and the
 * task's end. Only `submit_plan` may change anything in plan mode (planning/policy.ts); the rest of the writes here
 * (`record_deviation`, `update_plan_step`, `finish_task`) are refused until the person approved.
 */
import type { StandardSchemaV1 } from '@cuckcode/memory';
import { emitKnownUnknowns, verificationOf, type VerifierReport } from '../../done/index.ts';
import { closeGateOf, judgeOnce, ownerOf, workingChanges } from '../../done/gate.ts';
import { noteFinishReturn } from '../../done/judged.ts';
import { verifierReport } from '../../done/turn-end.ts';
import { forbiddenPathsOf } from '../../invariants/index.ts';
import type { ToolHostPort } from '../../ports.ts';
import { MAX_QUALITY_RETURNS } from '../../quality/ports.ts';
import { buildRepoIndex } from '../../repo-map/build.ts';
import { findSymbol, impactOf } from '../../repo-map/query.ts';
import { toolHostSource } from '../../repo-map/tool-host-source.ts';
import type { RepoIndex } from '../../repo-map/types.ts';
import type { FileProbe, ForbiddenPath } from '../../planning/critic.ts';
import {
  closePlan,
  markStep,
  planMarkdown,
  planToReport,
  recordDeviation,
  stepPart,
  todoPart,
} from '../../planning/record.ts';
import { PLAN_CLOSE_TOOL } from '../../planning/policy.ts';
import { bad, isRec, parsePlanDocument, schemaOf, str, strings } from '../../planning/schema.ts';
import { submitPlan } from '../../planning/service.ts';
import { memoryPlanStore, type PlanStore } from '../../planning/store.ts';
import type { PlanChange, PlanStepProgress } from '../../planning/types.ts';
import { defineTool, defineToolSet, type AgentToolResult, type AnyAgentTool } from '../types.ts';

export interface PlanningDeps {
  readonly store?: PlanStore;
  /** Invariants and instruction rules that rule paths out, per project (from the invariants registry). */
  readonly forbidden?: (projectId: string) => readonly ForbiddenPath[];
  /** What the verifier says about the task at its end; null when none ran. */
  readonly verifier?: (sessionId: string, signal: AbortSignal) => Promise<VerifierReport | null>;
  /** The repo map rebuilds when older than this (default 60 s). */
  readonly mapMaxAgeMs?: number;
}

function toolHostProbe(host: ToolHostPort | null): FileProbe | null {
  if (host === null) return null;
  return {
    async exists(path, signal) {
      const result = await host.call({ tool: 'fs.stat', input: { path } }, { signal });
      return result.ok;
    },
  };
}

const PLAN_JSON = {
  type: 'object',
  properties: {
    // The limits ../../planning/schema.ts enforces, stated here so the model meets them first time (2026-11-26: two
    // plans were refused for a step title over 300 characters).
    title: { type: 'string', maxLength: 200 },
    context: { type: 'string', maxLength: 8000, description: 'The problem and the intended outcome.' },
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, reason: { type: 'string' } },
        required: ['text', 'reason'],
      },
    },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', maxLength: 40 },
          title: {
            type: 'string',
            maxLength: 300,
            description: 'A short name for the step (at most 300 characters); detail goes in `check` and `files`.',
          },
          files: {
            type: 'array',
            items: {
              type: 'object',
              properties: { path: { type: 'string' }, isNew: { type: 'boolean' } },
              required: ['path'],
            },
          },
          reuses: { type: 'array', items: { type: 'string' } },
          check: {
            type: 'string',
            description:
              'How this step will be checked. Required. For a step that builds a behaviour (an AI, physics, a loop, a ' +
              'service, a UI flow), check it run WHOLE and closed loop, not only its parts: an AI drives a full lap ' +
              'through the real physics and stays on the road; a service answers a real request through it. The last ' +
              'step checks the whole result the way it will be used.',
          },
          laneId: { type: 'string' },
          estimate: { type: 'object', properties: { minutes: { type: 'number' }, costUsd: { type: 'number' } } },
        },
        required: ['id', 'title', 'files', 'check'],
      },
    },
    lanes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          stepIds: { type: 'array', items: { type: 'string' } },
          machine: { type: 'string' },
        },
        required: ['id', 'stepIds'],
      },
    },
    risks: { type: 'array', items: { type: 'string' } },
    assumptions: { type: 'array', items: { type: 'string' } },
    knownUnknowns: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'context', 'steps'],
  additionalProperties: false,
} as const;

const objectSchema = (
  properties: Record<string, unknown>,
  required: readonly string[],
): Readonly<Record<string, unknown>> => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const PROGRESS: readonly PlanStepProgress[] = ['pending', 'in_progress', 'done', 'skipped', 'blocked'];

export function createPlanningToolSet(deps: PlanningDeps = {}) {
  return defineToolSet('planning', (context) => {
    // The runtime's store when it has one: the plan this folder writes is the plan the gate holds the work to.
    const store = deps.store ?? context.harness?.planStore ?? memoryPlanStore();
    const harness = context.harness;
    const { ports } = context;
    let cached: RepoIndex | null = null;
    async function repoMap(signal: AbortSignal): Promise<RepoIndex | null> {
      if (ports.toolHost === null) return null;
      const now = ports.clock.now();
      if (cached !== null && now - cached.builtAt < (deps.mapMaxAgeMs ?? 60_000)) return cached;
      cached = await buildRepoIndex(
        toolHostSource(ports.toolHost, { dataFolder: harness?.dataFolder ?? null }),
        { now, dataFolder: harness?.dataFolder ?? null, previous: cached },
        signal,
      );
      return cached;
    }

    const submit = defineTool({
      name: 'submit_plan',
      description:
        'Writes the plan and puts it in front of the person. It is the ONLY thing plan mode lets you write. Every step ' +
        'names its files (mark new ones with isNew), the code it reuses and how it is checked; a critic checks the plan ' +
        'against the code first and the problems come back to you to fix. Calling it again makes a new version. It does ' +
        'not start the work: nothing runs until the person approves, and a plan that waits for them ENDS the turn ' +
        '(their answer is your next message). A new version of an APPROVED plan that only adds ' +
        'to finished steps or the risks, assumptions and unknowns stays approved and the work goes on; one that changes a ' +
        'remaining step, the decisions or the steps themselves needs the person again.',
      input: schemaOf(parsePlanDocument),
      inputJsonSchema: PLAN_JSON,
      readOnly: false,
      effect: 'memory',
      tier: 1,
      target: (input) => input.title,
      async execute(run, input) {
        const probe = toolHostProbe(ports.toolHost);
        if (probe === null)
          return { ok: false, reason: 'gap', message: 'there is no project to check the plan against' };
        const plan = await submitPlan({
          store,
          probe,
          forbidden: [
            ...(deps.forbidden?.(run.session.projectId) ?? []),
            ...forbiddenPathsOf((await harness?.invariants(run.session.projectId, run.signal)) ?? []),
          ],
          projectId: run.session.projectId,
          sessionId: run.session.id,
          document: input,
          newId: ports.newId,
          now: ports.clock.now(),
          signal: run.signal,
        });
        run.emitPart(todoPart(plan));
        for (const step of plan.document.steps) {
          const part = stepPart(plan, step.id);
          if (part !== null) run.emitPart(part);
        }
        const problems = plan.critique?.problems ?? [];
        const advice = plan.critique?.advice ?? [];
        // A plan waiting for the person hands the turn over at once (backlog submit-plan-parked-question-never-surfaced:
        // "it should have been turned over to me the instant it proposed the plan"): the answer parks the turn, so the
        // loop ends it there, the session waits on the person, and nothing re-reads or re-submits meanwhile.
        const waiting = plan.status === 'critiqued' && problems.length === 0;
        return {
          ok: true,
          value: {
            ...(waiting ? { parked: true } : {}),
            planId: plan.id,
            version: plan.version,
            status: plan.status,
            problems,
            ...(advice.length === 0 ? {} : { advice }),
            next:
              problems.length > 0
                ? 'fix every problem and submit the plan again'
                : plan.status === 'approved'
                  ? 'the plan stays approved (only finished steps or the notes changed): carry on with the next step'
                  : 'the plan is waiting for the person to approve it; nothing runs before then. The turn ends here: ' +
                    'their approval, or what they want changed, is your next message' +
                    (advice.length > 0
                      ? "; the critic's advice is above, for a new version if they ask for one (a check that runs " +
                        'the behaviour whole)'
                      : ''),
            markdown: planMarkdown(plan),
          },
        };
      },
    });

    const getPlan = defineTool({
      name: 'get_plan',
      description:
        "Reads this session's open plan: its steps, status, what was approved and every deviation. Says so when there is none.",
      input: schemaOf((value) => (isRec(value) && Object.keys(value).length === 0 ? {} : bad('takes no input'))),
      inputJsonSchema: objectSchema({}, []),
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: () => 'plan',
      async execute(run) {
        const plan = await store.current(run.session.id);
        return plan === null
          ? { ok: false, reason: 'gap', message: 'this session has no open plan' }
          : { ok: true, value: plan };
      },
    });

    const deviation = defineTool({
      name: 'record_deviation',
      description:
        'Writes a deviation from the approved plan into it, with the reason. A new step, a dropped check, a different ' +
        'approach, or a file outside the approved steps STOPS the work for re-approval: the answer says so and you must ' +
        'wait for the person. Anything inside the approved scope is only recorded.',
      input: schemaOf((value): { stepId: string | null; reason: string; change: PlanChange } => {
        if (!isRec(value)) return bad('expected an object');
        const kind = value['kind'];
        const stepId = typeof value['stepId'] === 'string' ? value['stepId'] : null;
        const reason = str(value['reason'], 'reason', 1000);
        if (kind === 'touch') return { stepId, reason, change: { kind, paths: strings(value['paths'], 'paths', 100) } };
        if (kind === 'new_step') return { stepId, reason, change: { kind, title: str(value['title'], 'title', 300) } };
        if (kind === 'drop_check')
          return { stepId, reason, change: { kind, stepId: str(value['stepId'], 'stepId', 40) } };
        if (kind === 'new_approach') {
          return {
            stepId,
            reason,
            change: {
              kind,
              stepId: str(value['stepId'], 'stepId', 40),
              summary: str(value['summary'], 'summary', 1000),
            },
          };
        }
        return bad('kind: touch, new_step, drop_check or new_approach');
      }),
      inputJsonSchema: objectSchema(
        {
          kind: { enum: ['touch', 'new_step', 'drop_check', 'new_approach'] },
          reason: { type: 'string' },
          stepId: { type: 'string' },
          paths: { type: 'array', items: { type: 'string' } },
          title: { type: 'string' },
          summary: { type: 'string' },
        },
        ['kind', 'reason'],
      ),
      readOnly: false,
      effect: 'memory',
      tier: 1,
      target: (input) => input.reason,
      async execute(run, input): Promise<AgentToolResult<unknown>> {
        const plan = await store.current(run.session.id);
        if (plan === null) return { ok: false, reason: 'gap', message: 'this session has no open plan' };
        const result = recordDeviation(plan, { ...input, now: ports.clock.now() });
        await store.save(result.plan);
        if (result.stopped) {
          return {
            ok: true,
            value: {
              stopped: true,
              status: result.plan.status,
              reasons: result.reasons,
              next: 'submit the changed plan and wait for the person to approve it',
            },
          };
        }
        return { ok: true, value: { stopped: false, recorded: true } };
      },
    });

    const progress = defineTool({
      name: 'update_plan_step',
      description:
        'Ticks a plan step (pending, in_progress, done, skipped, blocked). Only after the plan was approved.',
      input: schemaOf((value): { stepId: string; status: PlanStepProgress } => {
        if (!isRec(value)) return bad('expected an object');
        const status = value['status'];
        if (typeof status !== 'string' || !PROGRESS.includes(status as PlanStepProgress))
          return bad(`status: one of ${PROGRESS.join(', ')}`);
        return { stepId: str(value['stepId'], 'stepId', 40), status: status as PlanStepProgress };
      }),
      inputJsonSchema: objectSchema({ stepId: { type: 'string' }, status: { enum: PROGRESS } }, ['stepId', 'status']),
      readOnly: false,
      effect: 'memory',
      tier: 1,
      target: (input) => input.stepId,
      async execute(run, input) {
        const plan = await store.current(run.session.id);
        if (plan === null) return { ok: false, reason: 'gap', message: 'this session has no open plan' };
        if (!plan.document.steps.some((step) => step.id === input.stepId)) {
          return { ok: false, reason: 'invalid', message: `no step ${input.stepId} in the plan` };
        }
        if (plan.status !== 'approved') return { ok: false, reason: 'refused', message: 'the plan is not approved' };
        const next = markStep(plan, input.stepId, input.status, ports.clock.now());
        await store.save(next);
        const part = stepPart(next, input.stepId);
        if (part !== null) run.emitPart(part);
        run.emitPart(todoPart(next));
        return { ok: true, value: { stepId: input.stepId, status: input.status, plan: next.status } };
      },
    });

    // Closing is the person's: the tool asks them in every mode (Bypass, Auto's reviewer and allow rules never answer
    // it) and refuses where nobody can be asked. It exists for "we're done with that plan" said in the chat.
    const close = defineTool({
      name: PLAN_CLOSE_TOOL,
      description:
        "Closes this session's open plan, ONLY when the person says they are done with it or want to set it aside " +
        '("we\'re done with that plan", "leave the rest, let\'s do X now"). It always asks the person first, in every ' +
        'mode, and closes nothing unless they agree: never call it because you think the plan is finished or in your ' +
        'way. The steps not finished are kept on the plan as left open. Once closed, the plan no longer holds your ' +
        'changes and you stop updating its steps.',
      input: schemaOf((value) => {
        if (!isRec(value)) return bad('expected an object');
        const said = value['said'];
        return { said: said === undefined || said === null ? null : str(said, 'said', 500) };
      }),
      inputJsonSchema: objectSchema(
        { said: { type: 'string', maxLength: 500, description: 'What the person said that asks for it.' } },
        [],
      ),
      readOnly: false,
      effect: 'memory',
      tier: 1,
      target: () => 'close plan',
      async execute(run, input): Promise<AgentToolResult<unknown>> {
        const plan = await store.current(run.session.id);
        if (plan === null) return { ok: false, reason: 'gap', message: 'this session has no open plan' };
        if (run.askPerson === undefined) {
          return {
            ok: false,
            reason: 'refused',
            message: 'nobody can be asked here: the person closes the plan from the plan panel, or with /plan done',
          };
        }
        const open = plan.document.steps.filter((step) => {
          const mark = plan.progress[step.id];
          return mark !== 'done' && mark !== 'skipped';
        });
        const left = open.length === 0 ? 'every step is finished' : `left open: ${open.map((s) => s.id).join(', ')}`;
        const decision = await run.askPerson(
          `close plan: ${plan.document.title} (${left})`,
          input.said === null
            ? 'the agent asks to close the plan; only you can close it'
            : `the agent asks to close the plan, because you said: ${input.said}`,
        );
        if (decision === 'deny') {
          return { ok: false, reason: 'refused', message: 'the person kept the plan open: carry on with it' };
        }
        const closed = closePlan(plan, { by: null, now: ports.clock.now() });
        await store.save(closed);
        return {
          ok: true,
          value: {
            planId: closed.id,
            status: closed.status,
            leftOpen: closed.closure?.leftOpen ?? [],
            next:
              'the plan is closed: it no longer holds your changes, and you do not update its steps. Work on what the ' +
              'person asks next. If you keep a project plan document for this work (update_project_document, kind ' +
              'plan), put a line "Status: closed" near its top so later sessions see it is closed.',
          },
        };
      },
    });

    const impact = defineTool({
      name: 'repo_impact',
      description:
        'Answers "which modules does this change touch": the modules of the files you name, then every module that ' +
        'imports them, each with the file and line that joins it. Paths the map does not know come back as unknownPaths ' +
        '(new files, other trees), never dropped. The map is built from the files as they are now, in this sandbox.',
      input: schemaOf((value) =>
        isRec(value) ? { paths: strings(value['paths'], 'paths', 200) } : bad('expected an object'),
      ),
      inputJsonSchema: objectSchema({ paths: { type: 'array', items: { type: 'string' } } }, ['paths']),
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (input) => input.paths.join(', '),
      async execute(run, input) {
        const index = await repoMap(run.signal);
        if (index === null) return { ok: false, reason: 'gap', message: 'there is no project to map' };
        return { ok: true, value: impactOf(index, input.paths) };
      },
    });

    const symbol = defineTool({
      name: 'find_symbol',
      description:
        'Code search by symbol name over the repo map: functions, classes, types, structs, with file and line, exact ' +
        'matches first. It finds declarations, not text: use grep for text.',
      input: schemaOf((value) => {
        if (!isRec(value)) return bad('expected an object');
        const limit = value['limit'];
        return {
          query: str(value['query'], 'query', 200),
          limit: typeof limit === 'number' && limit >= 1 && limit <= 100 ? Math.floor(limit) : 20,
        };
      }),
      inputJsonSchema: objectSchema(
        { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 100 } },
        ['query'],
      ),
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (input) => input.query,
      async execute(run, input) {
        const index = await repoMap(run.signal);
        if (index === null) return { ok: false, reason: 'gap', message: 'there is no project to map' };
        return { ok: true, value: findSymbol(index, input.query, input.limit) };
      },
    });

    const finish = defineTool({
      name: 'finish_task',
      description:
        'Ends the task and reports what you did NOT verify and what you assumed, beside what the verifier says. It always ' +
        'reports, even when there is nothing left (it then says so). Do not claim "done" in words without calling it. ' +
        'The task counts as VERIFIED only when a test the verifier ran passed, or when you checked the result in this ' +
        'turn from a second machine: name `servedOn` (the machine id it runs on, or "local" for this host) and ' +
        '`checkedFrom` (the machine you checked it from with run_on_machine, or "local" for run_command, e.g. ' +
        '`curl -m 10 http://<ip>:<port>/`). A project with no test setup can still be verified: give `testCommand` (the ' +
        'command that tests the result, e.g. `node scripts/check-all.mjs`); it is run here and now, and its exit code 0 ' +
        'counts as a passed check. Otherwise it is reported "unverified": say so, never "it works".',
      input: schemaOf((value) => {
        if (!isRec(value)) return bad('expected an object');
        const name = (key: string): string | undefined => {
          const field = value[key];
          if (field === undefined || field === null) return undefined;
          return typeof field === 'string' && field.length <= 120 ? field : bad(`${key}: a machine id or "local"`);
        };
        const servedOn = name('servedOn');
        const checkedFrom = name('checkedFrom');
        const testField = value['testCommand'];
        const testCommand =
          testField === undefined || testField === null
            ? undefined
            : typeof testField === 'string' && testField.trim() !== '' && testField.length <= 2000
              ? testField
              : bad('testCommand: a shell command of up to 2000 characters');
        return {
          ...(testCommand === undefined ? {} : { testCommand }),
          assumptions: strings(value['assumptions'], 'assumptions'),
          openQuestions: strings(value['openQuestions'], 'openQuestions'),
          ...(servedOn === undefined ? {} : { servedOn }),
          ...(checkedFrom === undefined ? {} : { checkedFrom }),
        };
      }),
      inputJsonSchema: objectSchema(
        {
          assumptions: { type: 'array', items: { type: 'string' } },
          openQuestions: { type: 'array', items: { type: 'string' } },
          servedOn: { type: 'string', maxLength: 120, description: 'The machine id the result runs on, or "local".' },
          checkedFrom: {
            type: 'string',
            maxLength: 120,
            description: 'The machine id you checked it from in this turn (not servedOn), or "local".',
          },
          testCommand: {
            type: 'string',
            maxLength: 2000,
            description: 'A command that tests the result; it is run now and exit code 0 counts as a passed check.',
          },
        },
        [],
      ),
      readOnly: false,
      effect: 'memory',
      tier: 1,
      target: () => 'finish task',
      async execute(run, input) {
        const plan = planToReport(await store.latest(run.session.id));
        // Round two (A5.44): with the host's close gate (its stopGate switch on), the definition of done decides; a
        // red one sends the task back as this call's answer, and nothing is reported finished. It judges the turn's
        // own change (the working tree's only when the turn changed nothing itself), shares the done gate's returns
        // and its judgement of an unchanged tree (../../done/judged.ts).
        let closed: VerifierReport | null = null;
        if (deps.verifier === undefined && harness !== undefined && closeGateOf(harness.verifier) !== null) {
          const own = run.turn?.changedPaths() ?? [];
          const changedPaths =
            own.length > 0 ? own : await workingChanges(ports.toolHost, harness.dataFolder, run.signal);
          const judged = await judgeOnce({
            ports,
            harness,
            session: run.session,
            changedPaths,
            signal: run.signal,
            // This call is a tool step of its own: the stop gate right after it sees one more.
            toolSteps: (run.turn?.toolSteps() ?? 0) + 1,
          });
          if (judged?.state === 'returned') {
            const turnKey = run.turn?.id ?? run.session.id;
            const count = noteFinishReturn(ownerOf(harness), turnKey);
            const last = count >= MAX_QUALITY_RETURNS;
            return {
              ok: false,
              reason: 'failed',
              message: [
                'Not finished: the checks of this change are red.',
                ...judged.reasons.map((reason) => `- ${reason}`),
                last
                  ? `This was the last of ${String(MAX_QUALITY_RETURNS)} returns: end your turn, and it ends not done.`
                  : `Fix these, then call finish_task again (${String(count)} of ${String(MAX_QUALITY_RETURNS)}).`,
                'If one cannot pass for a reason outside this task, end your turn with a line "Cannot pass: <why>": ' +
                  'it then ends at once as not done, with your reason.',
              ].join('\n'),
            };
          }
          closed = judged?.report ?? null;
        }
        const verifier =
          closed ??
          (deps.verifier !== undefined
            ? await deps.verifier(run.session.id, run.signal)
            : harness === undefined
              ? null
              : await verifierReport({ ports, harness, session: run.session, changedPaths: [], signal: run.signal }));
        // The agent's own test, run by the harness now (2026-11-26: a site whose check scripts all passed stayed
        // "unverified" three times, because only the verifier's checks counted and the project had none).
        let ownTest: { readonly name: string; readonly ok: boolean } | null = null;
        if (input.testCommand !== undefined && ports.toolHost !== null) {
          const ran = await ports.toolHost.call(
            { tool: 'cmd.run', input: { command: input.testCommand, timeoutMs: 300_000 } },
            { signal: run.signal },
          );
          ownTest = { name: `test: ${input.testCommand.slice(0, 80)}`, ok: ran.ok && ran.output.exitCode === 0 };
        }
        const withOwn: VerifierReport | null =
          ownTest === null
            ? verifier
            : {
                checksRun: [...(verifier?.checksRun ?? []), ownTest],
                checksSkipped: verifier?.checksSkipped ?? [],
                changedPaths: verifier?.changedPaths ?? [],
                coveredPaths: verifier?.coveredPaths ?? [],
              };
        const part = emitKnownUnknowns(
          (p) => {
            run.emitPart(p);
          },
          {
            id: `known_unknowns:${ports.newId()}`,
            plan,
            verifier: withOwn,
            assumptions: input.assumptions,
            openQuestions: input.openQuestions,
            verification: verificationOf({
              verifier: withOwn,
              probes: run.turn?.probes?.() ?? [],
              servedOn: input.servedOn ?? null,
              checkedFrom: input.checkedFrom ?? null,
            }),
          },
        );
        const verification = part.verification;
        return {
          ok: true,
          value: {
            items: part.items.length,
            ...(verification === undefined ? {} : { verification: verification.state, why: verification.reason }),
          },
        };
      },
    });

    const tools: readonly Omit<AnyAgentTool, 'folder'>[] = [
      submit,
      getPlan,
      deviation,
      progress,
      close,
      impact,
      symbol,
      finish,
    ] as readonly Omit<AnyAgentTool, 'folder'>[];
    return tools;
  });
}

/** The registered folder: an in-memory plan store per catalogue. A host that persists plans wires `createPlanningToolSet`. */
export const toolset = createPlanningToolSet();

export type { StandardSchemaV1 };

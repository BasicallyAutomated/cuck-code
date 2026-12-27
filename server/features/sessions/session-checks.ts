/**
 * A live session's check budget (A2b.16; ../check-budget, docs/architecture/check-budget.md § Wiring a host):
 *
 *  - `planTask` at each task start: a reply is a task (its id the reply's), a subagent's work is one (its session's
 *    id), both kept under the session (the crew card lists them with their why), and the decorated ports read them;
 *  - `reviewer`: `ports.reviewer = host.reviewer(reviewer)` (a skipped reviewer asks the person, never allows), and
 *    `attach`: `attachHostExtension(ports, CHECK_BUDGET, checkBudgetToolPort(...))` (the `checks` folder);
 *  - `ladderModel`: the ladder's no-tests review (A2.39) through `host.check({ kind: 'ladderReview', ... })`: a skipped
 *    review answers nothing (no climb), one that ran records whether it rejected the work;
 *  - the supervisor's judgment goes on the budget once per app (../check-budget/supervisor-judgment.ts).
 *
 * The workflow a task runs in names its level (`workflowId`): the workflow that started the session
 * (./workflow-of.ts), else null. `subagentChecksOf` is a plan as a crew card shows it (`SubagentNode.checks`). The
 * verifier's definition goes through `host.definition` (./session-verifier.ts). Wired only while the check-budget
 * module runs here and the person has an organisation. Every piece is best effort: a failure is logged and the check runs (the gates fail open TO the
 * check).
 */
import type { AgentSession, Mode, ModelEvent, ModelPort, ReviewerPort } from '@cuckcode/agent-runtime';
import {
  budgetedReviewer,
  CHECK_BUDGET,
  planSummary,
  type CheckPlan,
  type RiskyAction,
} from '@cuckcode/agent-runtime/checks';
import type { RuntimePorts } from '@cuckcode/agent-runtime/ports';
import { LADDER_REVIEW_REASON } from '@cuckcode/agent-runtime/subagents';
import { attachHostExtension } from '@cuckcode/agent-runtime/tools';
import { parseReview } from '@cuckcode/model-routing';
import type { SubagentChecks } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { checkBudgetHost, type CheckBudgetHost } from '../check-budget/host.ts';
import { installBudgetedJudgment } from '../check-budget/supervisor-judgment.ts';
import { checkBudgetToolPort } from '../check-budget/tool-port.ts';
import { wiringMutant } from './wiring-mutants.ts';

export interface SessionTask {
  /** The task's id: the reply's for the session's own work, the subagent's session id for a subagent's. */
  readonly taskId: string;
  /** The subagent whose work it is (its plan is kept under the session, so the crew card lists it), or null. */
  readonly subagentId: string | null;
  /** What the task asks (risky actions named in it raise what it requires). */
  readonly input: string;
  readonly mode: Mode;
}

export interface SessionChecks {
  readonly host: CheckBudgetHost;
  /** The session's reviewer on the budget: `ports.reviewer = checks.reviewer(reviewer)`. */
  reviewer(inner: ReviewerPort): ReviewerPort;
  /** The `checks` folder's port on the runtime's ports. */
  attach(ports: RuntimePorts): void;
  planTask(task: SessionTask): Promise<CheckPlan | null>;
  ladderModel(model: ModelPort): ModelPort;
}

const PUSH = /\bgit\s+push\b|\bpush (?:it|the branch|to)\b/i;
const DEPLOY = /\bdeploy/i;

/** The risky actions a task names before any of its work runs (the reviewer decorator also checks each action). */
export function riskyActionsOf(input: string, mode: Mode): readonly RiskyAction[] {
  const actions: RiskyAction[] = [];
  if (PUSH.test(input)) actions.push('push');
  if (DEPLOY.test(input)) actions.push('deploy');
  if (mode === 'bypass') actions.push('fullAccess');
  return actions;
}

/** A task's plan as its crew card shows it (A2b.16, § Subagents you can see). */
export function subagentChecksOf(plan: CheckPlan): SubagentChecks {
  return {
    preset: plan.preset,
    risk: plan.risk.level,
    checks: plan.checks.map((check) => ({
      kind: check.kind,
      run: check.run,
      required: check.required,
      cause: check.cause,
      requiredBy: check.requiredBy,
    })),
    summary: planSummary(plan),
  };
}

/**
 * `replyTaskId` is the reply's id: the session's own actions read its plan; a subagent's read the plan of its own
 * task (its session id) under the same session. `workflowId`: the workflow that started the session, or null.
 */
export function sessionChecks(
  services: AppServices,
  principal: Principal,
  session: Pick<AgentSession, 'id' | 'projectId'>,
  replyTaskId: string,
  workflowId: string | null = null,
): SessionChecks | null {
  const orgId = principal.org?.id ?? null;
  if (orgId === null || !moduleRuns(services, 'check-budget') || wiringMutant(services) === 'checkBudgetOff')
    return null;
  if (moduleRuns(services, 'supervisor')) installBudgetedJudgment(services);
  const host = checkBudgetHost(services, { userId: principal.userId, orgId });
  const tool = checkBudgetToolPort(services, principal);
  return {
    host,
    // `host.reviewer`'s decorator, reading the plan of the task the action belongs to.
    reviewer: (inner) =>
      budgetedReviewer(
        inner,
        (request) => host.planFor(session.id, request.session.parentId === null ? replyTaskId : request.session.id),
        host.sink,
      ),
    attach(ports) {
      attachHostExtension(ports, CHECK_BUDGET, tool);
    },
    async planTask(task) {
      try {
        return await host.plan({
          projectId: session.projectId,
          sessionId: session.id,
          subagentId: task.subagentId,
          taskId: task.taskId,
          workflowId,
          signals: {
            files: [],
            linesChanged: null,
            tripwireIds: [],
            earlierFailures: 0,
            riskyActions: riskyActionsOf(task.input, task.mode),
            proofRequires: [],
            addsTests: false,
          },
          classified: null,
        });
      } catch (error) {
        services.log.warn({ err: error, sessionId: session.id }, 'sessions: the task’s checks could not be planned');
        return null;
      }
    },
    ladderModel: (model) => ladderReviewGate(host, model),
  };
}

/** The ladder's review calls on the budget; every other call passes through. */
function ladderReviewGate(host: CheckBudgetHost, model: ModelPort): ModelPort {
  return {
    async *stream(request) {
      if (request.tier?.reason !== LADDER_REVIEW_REASON) {
        yield* model.stream(request);
        return;
      }
      const ledger = request.ledger;
      // A review checks a subagent's work: it reads that subagent's task plan.
      const checked = await host.check<readonly ModelEvent[]>({
        kind: 'ladderReview',
        projectId: ledger.projectId,
        sessionId: 'sessionId' in ledger ? ledger.sessionId : null,
        taskId: ledger.kind === 'subagent' ? ledger.subagentId : null,
        run: async () => {
          const events: ModelEvent[] = [];
          for await (const event of model.stream(request)) events.push(event);
          return events;
        },
        // Nothing to read: the ladder takes no verdict as "no climb".
        skipped: () => [],
        caught: (events) => {
          const text = events.map((event) => (event.type === 'text.delta' ? event.text : '')).join('');
          return parseReview(text)?.pass === false;
        },
      });
      yield* checked.result;
    },
  };
}

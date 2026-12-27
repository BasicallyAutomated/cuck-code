/**
 * One tool call of a step: find the tool, validate its input, read the session's mode NOW (a switch mid-session takes
 * effect at the next step; a subagent is held to its parent's current mode), gate it, journal that it started, run it.
 */
import { stripMachineSuffix } from '../gate/safe-commands.ts';
import {
  askReviewer,
  decide,
  DECLINED,
  denyRuleRefusal,
  modeRefusal,
  policyRefusal,
  refusalLine,
  subagentMode,
  type Refusal,
} from '../gate.ts';
import { REPORTING_TOOLS } from '../done/turn-end.ts';

/**
 * Tools whose only effect is to file a card that a person alone decides (the deploy desk's `request_deploy`: the
 * server's PERSON_ONLY_TOOLS). Asking "may it run?" first only doubled the person's clicks (2026-11-30: two
 * cards for one deploy), so outside Plan mode they run without the tool prompt; the card itself stays the decision.
 */
export const CARD_FILING_TOOLS: ReadonlySet<string> = new Set(['request_deploy', 'withdraw_deploy_request']);
import { blocking, fileViolations, preEditViolations, violationMessage } from '../invariants/gate.ts';
import type { JournalPort } from '../journal/types.ts';
import { contentOf, openPlanFor, pathsOf, type Harness } from '../planning/harness.ts';
import { decideAction, isPlanClose, isPlanWrite, PLANNING_FOLDER } from '../planning/policy.ts';
import { withRefusal } from '../planning/record.ts';
import { changedSince, holdToPlan, statusSnapshot } from '../planning/scope-watch.ts';
import type { RuntimePorts } from '../ports.ts';
import type { ToolRules } from '../tools/shared/rules.ts';
import type { AnyAgentTool, TurnView } from '../tools/types.ts';
import type {
  ActionRequest,
  AgentSession,
  LedgerContext,
  Mode,
  Part,
  Step,
  StepToolCall,
  StepToolOutcome,
} from '../types.ts';
import type { SessionWatch } from './watch.ts';
import { crossMachineLine, crossMachineRefusal, noteMachineOutput, otherMachinesSeen } from '../gate/cross-machine.ts';
import type { TurnIo } from './io.ts';

/** `value` with `scrub` applied to every string in it (keys of plain objects too); a picture's bytes are left alone. */
export function scrubValue<T>(value: T, scrub: (text: string) => string): T {
  const walk = (item: unknown): unknown => {
    if (typeof item === 'string') return scrub(item);
    if (Array.isArray(item)) return item.map(walk);
    if (typeof item === 'object' && item !== null && Object.getPrototypeOf(item) === Object.prototype) {
      const picture = 'mediaType' in item && typeof item.mediaType === 'string';
      return Object.fromEntries(
        Object.entries(item).map(([name, entry]) => [scrub(name), picture && name === 'data' ? entry : walk(entry)]),
      );
    }
    return item;
  };
  return walk(value) as T;
}

const SUMMARY_CHARS = 80;

/** One short line of a call's target for the start event. */
/** How long a call runs before the page is told it is running (the status line shows from 2 s, never flashing). */
export const RUNNING_TOOL_NOTICE_MS = 2_000;

export function startSummary(target: string): string {
  const line = target.replace(/\s+/g, ' ').trim();
  return line.length > SUMMARY_CHARS ? `${line.slice(0, SUMMARY_CHARS - 1)}…` : line;
}

/** How long a call says it may run (`timeoutMs`, or `timeout_seconds`), in ms; null when it names none. */
export function timeoutOf(value: unknown): number | null {
  if (typeof value !== 'object' || value === null) return null;
  const fields = value as Record<string, unknown>;
  const ms = fields['timeoutMs'] ?? fields['timeout_ms'];
  if (typeof ms === 'number' && ms > 0) return ms;
  const seconds = fields['timeout_seconds'] ?? fields['timeoutSeconds'];
  return typeof seconds === 'number' && seconds > 0 ? seconds * 1000 : null;
}

/** Thrown when the turn's signal aborts while a tool runs. */
export class Stopped extends Error {}

/**
 * `work`, until the turn's signal aborts: then `Stopped` at once, whatever the tool is doing. A host tool that never
 * reads the signal (a publish blocked on the engine, 2026-11-25: Stop answered 204 and the turn kept running) cannot
 * hold the turn: its promise is abandoned (`cancelled_by_person`), its late answer or failure dropped.
 */
export function untilStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    work.catch(() => undefined);
    return Promise.reject(new Stopped('cancelled_by_person'));
  }
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => {
      work.catch(() => undefined);
      reject(new Stopped('cancelled_by_person'));
    };
    signal.addEventListener('abort', stop, { once: true });
    void work.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', stop);
    });
  });
}

/** A host-gated tool goes straight to its host, whose gate decides (and asks back through the runtime). */
const HOST_GATED = { allowed: true, decision: 'host', personDecision: null, escalation: null } as const;
/** The plan itself in plan mode (A2.24): the one write plan mode allows, by the planning policy, not the mode table. */
const PLAN_WRITE = { allowed: true, decision: 'mode', personDecision: null, escalation: null } as const;
/** An allow rule (A2.14) lets a tool skip the prompt: the mode's own allowance, never Plan's refusal. */
const RULE_ALLOWED = { allowed: true, decision: 'mode', personDecision: null, escalation: null } as const;

/** The mode a session runs a step in: its own (as stored now), never above its parent's (as stored now). */
export async function effectiveMode(
  ports: RuntimePorts,
  session: AgentSession,
): Promise<{ session: AgentSession; mode: Mode }> {
  const live = (await ports.sessions.getSession(session.id)) ?? session;
  if (live.parentId === null) return { session: live, mode: live.mode };
  const parent = await ports.sessions.getSession(live.parentId);
  return { session: live, mode: subagentMode(parent?.mode ?? 'plan', live.mode) };
}

/** The ledger context of one reviewer check (§ AI spend › New contexts: `reviewerCheck`). */
export function reviewerLedger(session: AgentSession, checkId: string): LedgerContext {
  // Filed under the session its spend rolls up to: a subagent's checks under its parent's session, like its calls.
  const sessionId = 'sessionId' in session.ledger ? session.ledger.sessionId : session.id;
  return { kind: 'reviewerCheck', projectId: session.projectId, sessionId, checkId };
}

export interface ToolStepInput {
  readonly ports: RuntimePorts;
  /** The tools offered at this step (the profile's, then the session's own: A2.9). */
  readonly tools: readonly AnyAgentTool[];
  /** Allow and deny rules (A2.14): a denial refuses before anything is asked. */
  readonly rules?: ToolRules | undefined;
  readonly journal: JournalPort | null;
  readonly session: AgentSession;
  readonly call: StepToolCall;
  readonly io: TurnIo;
  readonly turnId: string;
  readonly signal: AbortSignal;
  readonly recent: readonly string[];
  readonly task: string;
  readonly watch: SessionWatch;
  /** The plan store, the invariants (A2.24, A2.28); absent in a bare test, which then has no plan. */
  readonly harness?: Harness | undefined;
  /** The turn, as its tools see it (../tools/types.ts › TurnView). */
  readonly turn?: TurnView | undefined;
  /** The profile's answer to a tool it does not offer (`SurfaceProfile.unofferedTool`); absent: "no tool named …". */
  readonly unoffered?: string | undefined;
}

export type ToolStep = Omit<Extract<Step, { kind: 'tool' }>, 'index' | 'durationMs'> & {
  readonly readOnly: boolean;
  /** One line for the reviewer's recent actions: the tool and its target (never a file's contents). */
  readonly line: string;
  /** What the step touched, for the tripwires at the step boundary (A2.27): the paths the call named, its target. */
  readonly paths: readonly string[];
  readonly target: string;
  /** Files the step changed (an edit's paths; what a command changed under an approved plan): the task's end. */
  readonly changed: readonly string[];
  /** Milliseconds the step spent waiting for a person's answer (an approval card left open): not run time. */
  readonly waitMs?: number;
};

const refused = (call: StepToolCall, outcome: StepToolOutcome): ToolStep => ({
  kind: 'tool',
  call,
  decision: 'refused',
  outcome,
  readOnly: true,
  line: `${call.name}: ${outcome.ok ? 'ok' : outcome.reason}`,
  paths: [],
  target: '',
  changed: [],
});

export async function runTool(input: ToolStepInput): Promise<ToolStep> {
  const { ports, call, io, signal } = input;
  const tool = input.tools.find((candidate) => candidate.name === call.name);
  if (tool === undefined)
    return refused(call, {
      ok: false,
      reason: 'unknown_tool',
      message:
        input.unoffered === undefined
          ? `no tool named ${call.name} is offered here`
          : `no tool named ${call.name} is offered here. ${input.unoffered}`,
    });
  const checked = await tool.input['~standard'].validate(call.input);
  if (checked.issues !== undefined) {
    const message = checked.issues.map((issue) => issue.message).join('; ');
    return refused(call, { ok: false, reason: 'invalid', message });
  }
  const { session, mode } = await effectiveMode(ports, input.session);
  // What will actually run, resolved before the gate (a tool's `prepare`), so the gate decides on that.
  const value =
    tool.prepare === undefined ? checked.value : await tool.prepare({ session, ports, signal }, checked.value);
  const action: ActionRequest = {
    sessionId: session.id,
    tool: tool.name,
    effect: tool.effect,
    target: tool.target(value),
    sessionRule: null,
  };
  // Who decides this call: the tool's own answer for this input, else its declared gate (../tools/types.ts).
  const hostGated = (tool.gatedByOf?.(value) ?? tool.gatedBy) === 'host';
  const named = pathsOf(value);
  const isEdit = !tool.readOnly && tool.effect === 'edit';
  const touched = { paths: named, target: action.target };
  const forced = input.watch.escalation;
  // Time a person takes to answer a card is waiting, not running: the loop takes it off the step's duration.
  let waitMs = 0;
  const askPerson: typeof io.askPerson = async (request, escalation, asking) => {
    const from = ports.clock.now();
    try {
      return await io.askPerson(request, escalation, asking);
    } finally {
      waitMs += Math.max(0, ports.clock.now() - from);
    }
  };
  const line = (outcome: StepToolOutcome): string =>
    `${tool.name} ${action.target}: ${outcome.ok ? 'ok' : outcome.reason}`.slice(0, 300);
  const stop = (
    message: string,
    refusal: Refusal,
    reason: 'refused' | 'declined_by_person' | 'refused_by_rule' = 'refused',
  ): ToolStep => {
    const outcome: StepToolOutcome = {
      ok: false,
      reason,
      message: `${message} (${refusalLine(refusal)})`,
      refusal,
    };
    return {
      kind: 'tool',
      call,
      decision: 'refused',
      outcome,
      readOnly: tool.readOnly,
      line: line(outcome),
      ...touched,
      changed: [],
      waitMs,
    };
  };
  const explained = input.rules?.explain(tool, action.target) ?? { verdict: 'none' as const, rule: null };
  const ruling = explained.verdict;
  if (explained.verdict === 'deny' && explained.rule !== null) {
    return stop('a deny rule forbids this action', denyRuleRefusal(explained.rule), 'refused_by_rule');
  }
  // Planning mode's policy first (A2.24): in plan mode nothing but the plan writes (and the shell runs only a command
  // the safe-command classifier proves read-only); while a plan is open nothing runs before approval and an edit only
  // inside the approved steps. It holds for host-gated tools too.
  const harness = input.harness;
  const plan = harness === undefined || tool.readOnly ? null : await openPlanFor(harness.planStore, ports, session);
  const planVerdict = decideAction({
    mode,
    tool: { name: tool.name, folder: tool.folder, readOnly: tool.readOnly },
    effect: tool.effect,
    paths: isEdit ? named : [],
    plan,
    dataFolder: harness?.dataFolder ?? null,
    command: tool.effect === 'execute' ? action.target : undefined,
  });
  if (!planVerdict.allow) {
    // Under an approved plan the refusal is written into it, so the person sees what stopped the agent and can set
    // the plan aside (the other statuses already show their own state: waiting, stopped for re-approval).
    if (mode !== 'plan' && plan?.status === 'approved' && harness !== undefined)
      await harness.planStore.save(withRefusal(plan, `${action.target}: ${planVerdict.reason}`, ports.clock.now()));
    return stop(
      planVerdict.reason,
      mode === 'plan' ? modeRefusal('plan') : policyRefusal('plan.policy', planVerdict.reason),
    );
  }
  // The project's accepted invariants (A2.28): a path rule, or the whole new content, refuses the edit before it runs.
  const invariants = harness === undefined || !isEdit ? [] : await harness.invariants(session.projectId, signal);
  const before = preEditViolations(invariants, named, contentOf(value));
  if (before.length > 0) return stop(violationMessage(before), policyRefusal('invariants', violationMessage(before)));
  const planWrite = mode === 'plan' && isPlanWrite(tool);
  // The cross-machine check (../gate/cross-machine.ts): an action on machine B after machine A's output in this
  // session. Where nobody would be asked (Bypass, an allow rule), the reviewer must allow it; anything else refuses.
  const sessionKey = 'sessionId' in session.ledger ? session.ledger.sessionId : session.id;
  // Every tool that reaches a machine names it (run_on_machine, ssh_*, the trees and fleet tools: review F3), so its
  // answer is noted as that machine's words; only an action that CHANGES something there is checked (a read on B
  // after A's output brings words in, it does not act on them).
  const machine = tool.machineOf?.(value) ?? null;
  const others = machine === null || mode === 'plan' || tool.readOnly ? [] : otherMachinesSeen(sessionKey, machine);
  const recent =
    others.length === 0 || machine === null ? input.recent : [...input.recent, crossMachineLine(others, machine)];
  if (others.length > 0 && !hostGated && (mode === 'bypass' || ruling === 'allow')) {
    const answer = await askReviewer(
      ports.reviewer,
      {
        session: { ...session, mode },
        task: input.task,
        recent,
        action,
        machineId: machine,
        ledger: reviewerLedger(session, ports.newId()),
      },
      ports.clock,
      signal,
    );
    if (answer.verdict !== 'allow')
      return stop('an action on a second machine was not allowed', crossMachineRefusal(answer.reason));
  }
  const gate = hostGated
    ? HOST_GATED
    : planWrite
      ? PLAN_WRITE
      : (ruling === 'allow' ||
            REPORTING_TOOLS.has(tool.name) ||
            CARD_FILING_TOOLS.has(tool.name) ||
            isPlanClose(tool)) &&
          mode !== 'plan' &&
          forced === null
        ? RULE_ALLOWED
        : await decide(
            mode,
            tool.readOnly ? 'read' : tool.effect,
            {
              session: { ...session, mode },
              task: input.task,
              recent,
              action,
              machineId: machine,
              ledger: reviewerLedger(session, ports.newId()),
            },
            {
              reviewer: ports.reviewer,
              clock: ports.clock,
              askPerson: (escalation, asking) => askPerson(action, escalation, asking),
              forcedEscalation: forced,
              memory: ports.approvals ?? null,
            },
            signal,
          );
  // The person answered the rolling check's prompt (either way): it has done its job. (A host-gated tool's prompt
  // comes back through the runtime's answer to the host, which clears it there.)
  if (forced !== null && !tool.readOnly && !hostGated) input.watch.escalation = null;
  if (!gate.allowed) {
    return gate.personDecision === 'deny'
      ? stop('the person declined this action; do not retry it unchanged', DECLINED, 'declined_by_person')
      : stop(`the ${mode} mode does not allow this action`, modeRefusal(mode));
  }
  // Under an approved plan, a change that is not an edit (a command) is watched: what it changes outside the
  // approved steps stops the plan for re-approval (./../planning/scope-watch.ts).
  const watchScope =
    harness?.dataFolder != null &&
    plan?.status === 'approved' &&
    !tool.readOnly &&
    !isEdit &&
    tool.folder !== PLANNING_FOLDER;
  const statusBefore = watchScope ? await statusSnapshot(ports.toolHost, harness.dataFolder, signal) : null;
  const emitPart = (part: Part): void => {
    io.emit({ type: 'part', turnId: input.turnId, part });
  };
  // Written BEFORE it runs: a restart that finds this without the step knows the call may have had its effect.
  if (!tool.readOnly && input.journal !== null)
    await input.journal.append(
      { kind: 'tool.started', sessionId: session.id, turnId: input.turnId, callId: call.id },
      ports.clock.now(),
    );
  // A changed action of this tool, learned mid-run, goes through the same gate as the first (never around it).
  const gateAgain = async (target: string): Promise<boolean> => {
    const changed: ActionRequest = { ...action, target };
    const rule = input.rules?.explain(tool, target) ?? { verdict: 'none' as const, rule: null };
    if (rule.verdict === 'deny') return false;
    if (rule.verdict === 'allow' && mode !== 'plan') return true;
    // One card per call (2026-11-25: a run_on_machine card, then the same command again "as a shell"): the
    // person already allowed THIS command; only how it runs on the same machine changed, which the machine's own
    // level still governs. Anything else that changed goes through the gate again.
    if (gate.decision === 'person' && stripMachineSuffix(target) === stripMachineSuffix(action.target)) return true;
    const again = await decide(
      mode,
      tool.effect,
      {
        session: { ...session, mode },
        task: input.task,
        recent: input.recent,
        action: changed,
        machineId: machine,
        ledger: reviewerLedger(session, ports.newId()),
      },
      {
        reviewer: ports.reviewer,
        clock: ports.clock,
        askPerson: (escalation, asking) => askPerson(changed, escalation, asking),
        forcedEscalation: null,
        memory: ports.approvals ?? null,
      },
      signal,
    );
    return again.allowed;
  };
  // A call still running after RUNNING_TOOL_NOTICE_MS tells the page what runs, on what, and for how long it may
  // (2026-12-07, silent turns); a fast call says nothing, so a turn's events are as before and the line never flashes.
  const startedAt = ports.clock.now();
  const notice = new AbortController();
  void ports.clock.sleep(RUNNING_TOOL_NOTICE_MS, notice.signal).then(
    () => {
      io.emit({
        type: 'activity',
        turnId: input.turnId,
        activity: {
          kind: 'running_tool',
          at: startedAt,
          callId: call.id,
          tool: tool.name,
          target: startSummary(action.target),
          timeoutMs: timeoutOf(value),
        },
      });
    },
    () => undefined,
  );
  let outcome: StepToolOutcome;
  try {
    // Stop ends the call at once, even one whose tool never reads the signal (`untilStopped`).
    const result = await untilStopped(
      tool.execute(
        {
          session: { ...session, mode },
          ports,
          ledger: session.ledger,
          signal,
          emitPart,
          ...(tool.readOnly || hostGated ? {} : { gateAgain }),
          // Whatever the mode: the person, never the reviewer or a rule (a credential's first use, ../tools/credentials).
          askPerson: (target: string, reason: string) =>
            askPerson({ ...action, target, sessionRule: null }, reason, signal),
          ...(input.turn === undefined ? {} : { turn: input.turn }),
        },
        value,
      ),
      signal,
    );
    outcome = result.ok
      ? { ok: true, value: result.value }
      : { ok: false, reason: result.reason, message: result.message };
  } catch (error) {
    if (error instanceof Stopped || signal.aborted) throw error instanceof Stopped ? error : new Stopped();
    const message = error instanceof Error ? error.message : 'the tool failed';
    outcome = { ok: false, reason: 'failed', message };
  } finally {
    notice.abort();
  }
  if (ports.scrubResult !== undefined) {
    const scrub = await ports.scrubResult().catch(() => null);
    if (scrub !== null)
      outcome = outcome.ok
        ? { ok: true, value: scrubValue(outcome.value, scrub) }
        : { ok: false, reason: outcome.reason, message: scrub(outcome.message) };
  }
  // Whatever it answered (a result or a failure message) is now this machine's words in the session.
  if (machine !== null && tool.answeredByServer !== true) noteMachineOutput(sessionKey, machine);
  let changed: readonly string[] = isEdit && outcome.ok ? named : [];
  if (isEdit && outcome.ok && invariants.length > 0) {
    // A partial edit's new content is only known now: read it back and hold it to the invariants.
    const after = blocking(await fileViolations(ports.toolHost, invariants, named, signal));
    if (after.length > 0) {
      outcome = { ok: false, reason: 'failed', message: `the edit was made, but ${violationMessage(after)}: fix it` };
    }
  }
  // An edit under an approved plan to a file no step names is allowed (./../planning/policy.ts) and recorded on the plan.
  if (isEdit && outcome.ok && plan?.status === 'approved' && harness?.planStore != null && named.length > 0) {
    await holdToPlan({
      store: harness.planStore,
      plan,
      action: action.target,
      changed: named,
      now: ports.clock.now(),
      dataFolder: harness.dataFolder ?? null,
    });
  }
  if (watchScope && statusBefore !== null) {
    const statusAfter = await statusSnapshot(ports.toolHost, harness.dataFolder, signal);
    const own = new Set(tool.ownWrites ?? []);
    // The harness's own record (the acceptance list's evidence) is no change of the agent's.
    const moved = (statusAfter === null ? [] : changedSince(statusBefore, statusAfter, harness.dataFolder)).filter(
      (path) => !own.has(path),
    );
    changed = moved;
    const held = await holdToPlan({
      store: harness.planStore,
      plan,
      action: action.target,
      changed: moved,
      now: ports.clock.now(),
      dataFolder: harness.dataFolder,
    });
    if (held.stopped) {
      const base = outcome.ok ? 'it ran' : `it failed (${outcome.message})`;
      outcome = {
        ok: false,
        reason: 'failed',
        message: `${base}, and it changed files outside the approved plan (${held.outside.join(', ')}): the work is stopped until the person approves the changed plan; submit it with submit_plan`,
      };
    }
  }
  return {
    kind: 'tool',
    call,
    decision: gate.decision,
    outcome,
    readOnly: tool.readOnly,
    line: line(outcome),
    ...touched,
    changed,
    waitMs,
  };
}

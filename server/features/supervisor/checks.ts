/**
 * The supervisor's mechanical checks (DESIGN § The supervisor › What it checks), pure: a target's snapshot
 * (./snapshot.ts reads it) and the thresholds in, at most one signal out. When several hold, the one a person can
 * act on soonest wins: a prompt nobody answered, then a loop, then a budget burn, then a stall, then a stuck queue.
 * The judgment's `drifting` (./judgment.ts) is only asked when none of these holds. A check whose protection is off
 * (./protections.ts) is not made at all.
 */
import { worstRepeat, type Mode, type SupervisorSignal } from '@cuckcode/agent-runtime';
import type { SupervisorProtectionValues } from '../../../src/api/contract/index.ts';
import { ALL_PROTECTIONS_ON } from './protections.ts';
import { PROGRESS_TOOLS, SUPERVISOR_RULES, type SupervisorRules, type SupervisorThresholds } from './rules.ts';

const MINUTE = 60_000;

/** How long an engine's background agents may work without a word before the session is called stalled. */
export const BACKGROUND_STALL_MINUTES = 120;
/** How long past its own timeout a tool call in flight is still waited on before the session is called stalled. */
export const IN_FLIGHT_GRACE_MINUTES = 5;

/** One tool step of the running turn (newest last). */
export interface ToolStepSeen {
  readonly name: string;
  /**
   * The call's input as stable JSON, or the digest of its whole input when the step holds only a summary of it (an
   * outside engine's step): two calls with the same name and key are the same call.
   */
  readonly key: string;
  /** The tool's failure message, or null when it succeeded. */
  readonly error: string | null;
  /**
   * Which of the engine's own subagents made it (the id of the call that started that subagent: Claude Code's
   * forwarded subagent and workflow steps), or null when the agent itself did. Absent: the agent itself.
   */
  readonly by?: string | null;
  readonly at: number;
}

export interface TargetSnapshot {
  /** `session:<id>`, `subagent:<id>` or `run:<id>`: one row in supervisor_targets. */
  readonly key: string;
  readonly target: SupervisorSignal['target'];
  readonly owner: { readonly userId: string; readonly orgId: string | null };
  readonly projectId: string;
  readonly sessionId: string | null;
  readonly title: string;
  /** What the agent was asked to do (the latest turn's input, or the session's title). */
  readonly goal: string;
  /** The session's status is running (or waiting on a person). */
  readonly running: boolean;
  /**
   * The session's permission mode. In `plan` writing files is off: progress is the plan (submit_plan), and neither the
   * judgment nor a nudge ever asks it for code. Absent or null: not known (a queued run).
   */
  readonly mode?: Mode | null;
  /** When the running turn began (ms); absent or null when no turn runs. */
  readonly turnStartedAt?: number | null;
  /** The latest event of the session, or its latest turn's start; null when it has none. */
  readonly lastEventAt: number | null;
  /**
   * Something of it waits on the person now (a card, or an edit's hunks to review: ../sessions/live.ts ›
   * `waitsOnPerson`): its silence is the person's, so it is never called stalled. Absent: no.
   */
  readonly waitingOnPerson?: boolean;
  /**
   * Since when the session's engine runs background agents of its own after an answer (Claude Code's background Agent
   * tasks, an Ultracode workflow: ../sessions/live.ts › `backgroundSince`); they work without a word, so the session
   * is busy, not stalled, for up to BACKGROUND_STALL_MINUTES. Absent or null: none.
   */
  readonly backgroundSince?: number | null;
  /**
   * Since when one tool call is in flight (started, not ended) and that tool's own timeout (ms): a long command or
   * wait writes no event, and is progress up to its timeout plus IN_FLIGHT_GRACE_MINUTES. Absent or null: none.
   */
  readonly toolRunningSince?: number | null;
  readonly toolTimeoutMs?: number | null;
  /**
   * The running turn's latest tool steps, newest last: that turn's only (an earlier turn's, or one read in from a
   * transcript, is never its loop), the agent's own last `loopWindowSteps` and its engine's subagents' last
   * `loopWindowSteps` (./snapshot.ts reads them apart). Empty when no turn runs.
   */
  readonly toolSteps: readonly ToolStepSeen[];
  readonly prompts: readonly { readonly id: string; readonly askedAt: number; readonly decidedAt: number | null }[];
  /**
   * The ledger's spend for the session inside the burn window, from the window's start or from the running turn's
   * start when that is later (priced calls; an unpriced one adds nothing).
   */
  readonly windowSpendUsd: number;
  /** When that window began (ms). Absent: `burnWindowMinutes` before now. */
  readonly spendSince?: number;
  /**
   * Whether the running turn made a change, ran a test or wrote a message inside that window (1) or not (0); and any
   * turn, in all the session's history (./snapshot.ts reads only whether, never how many).
   */
  readonly progressInWindow: number;
  readonly progressAllTime: number;
  /** A queued run of the target that has not started: when it was queued. */
  readonly queuedSince: number | null;
  /** The model the session last ran on, and its tier (the ledger's latest row). */
  readonly modelId: string | null;
  readonly tier: 'fast' | 'standard' | 'strong' | 'frontier' | null;
}

/**
 * The steps the loop check counts, each agent's last `windowSteps` (one agent's flood never pushes another's repeats
 * out of the window). While the engine's own background agents work (a workflow's lanes, background Agent tasks),
 * only the agent's own steps: the lanes are not the agent, and lanes doing similar work are no loop of its (2026-11-29:
 * a nine-lane workflow's forwarded steps read as one agent repeating itself, and its turn was stopped, lanes and all).
 */
function loopWindow(snapshot: TargetSnapshot, windowSteps: number): readonly ToolStepSeen[] {
  const background = (snapshot.backgroundSince ?? null) !== null;
  const perAgent = new Map<string | null, ToolStepSeen[]>();
  for (const step of snapshot.toolSteps) {
    const by = step.by ?? null;
    if (background && by !== null) continue;
    perAgent.set(by, [...(perAgent.get(by) ?? []), step]);
  }
  return [...perAgent.values()].flatMap((steps) => steps.slice(-windowSteps));
}

const minutes = (ms: number): string => `${String(Math.round(ms / MINUTE))} minutes`;

/** The one signal a target shows now, or null: it is making progress (or is not running). */
export function mechanicalSignal(
  snapshot: TargetSnapshot,
  thresholds: SupervisorThresholds,
  now: number,
  rules: SupervisorRules = SUPERVISOR_RULES,
  protections: SupervisorProtectionValues = ALL_PROTECTIONS_ON,
): SupervisorSignal | null {
  const signal = (kind: SupervisorSignal['kind'], evidence: string): SupervisorSignal => ({
    kind,
    target: snapshot.target,
    evidence,
    source: 'mechanical',
    at: now,
  });

  const oldest = snapshot.prompts
    .filter((prompt) => prompt.decidedAt === null)
    .map((prompt) => (rules.promptAgeFromAsked ? prompt.askedAt : (prompt.decidedAt ?? now)))
    .reduce((min, at) => Math.min(min, at), Number.POSITIVE_INFINITY);
  const unanswered = Number.isFinite(oldest) && now - oldest >= thresholds.unansweredMinutes * MINUTE;
  if (protections.unansweredPrompts && unanswered) {
    return signal('unanswered_prompt', `a permission prompt has waited ${minutes(now - oldest)} for an answer`);
  }

  if (snapshot.running) {
    const recent = loopWindow(snapshot, thresholds.loopWindowSteps);
    // The one repeat detector, shared with the turn loop's loop breaker (agent-runtime's supervisor/repeats.ts).
    const repeat = worstRepeat(recent, rules.loopCountsRepeats);
    if (protections.loops && repeat !== null && repeat.times >= thresholds.loopRepeats) {
      const who = repeat.by === null ? '' : ' (one of its subagents)';
      const steps = recent.filter((step) => (step.by ?? null) === repeat.by).length;
      const evidence =
        repeat.what === 'error'
          ? `${repeat.name} failed ${String(repeat.times)} times with "${repeat.message.slice(0, 120)}"${who}`
          : `the same ${repeat.name} call ${String(repeat.times)} times in the last ${String(steps)} steps${who}`;
      return signal('looping', evidence);
    }

    const progress = rules.burnProgressInWindow ? snapshot.progressInWindow : snapshot.progressAllTime;
    if (protections.spend && snapshot.windowSpendUsd >= thresholds.burnUsd && progress === 0) {
      const window = now - (snapshot.spendSince ?? now - thresholds.burnWindowMinutes * MINUTE);
      return signal(
        'budget_burn',
        `$${snapshot.windowSpendUsd.toFixed(2)} spent in ${minutes(window)} with no change, test or message`,
      );
    }

    const since = rules.stallFromLastEvent ? snapshot.lastEventAt : now;
    const limit = rules.leavesHealthyAlone ? thresholds.stalledMinutes * MINUTE : 0;
    // A session waiting on the person is not stalled (2026-11-28: a worker's edit waited for its review, the turn
    // was stopped and restarted under the person after 16 minutes; a pending card has its own reminder above).
    // Background agents of the engine at work are not a stall, for a while (2026-11-28: an eight-reviewer Ultracode
    // workflow worked 20 minutes in silence, and the turn was stopped, workflow and all).
    const background = snapshot.backgroundSince ?? null;
    const inBackground = background !== null && now - background < BACKGROUND_STALL_MINUTES * MINUTE;
    const running = snapshot.toolRunningSince ?? null;
    const inFlight =
      running !== null && now - running < (snapshot.toolTimeoutMs ?? 0) + IN_FLIGHT_GRACE_MINUTES * MINUTE;
    if (
      protections.stalls &&
      since !== null &&
      now - since >= limit &&
      snapshot.waitingOnPerson !== true &&
      !inBackground &&
      !inFlight
    ) {
      return signal('stalled', `no events for ${minutes(now - since)} while running`);
    }
  }

  if (snapshot.queuedSince !== null) {
    const waited = now - snapshot.queuedSince;
    if (protections.stuckQueue && rules.queueWaitCompared && waited >= thresholds.queueStuckMinutes * MINUTE) {
      return signal('queue_stuck', `queued for ${minutes(waited)} and not started`);
    }
  }
  return null;
}

/** Whether a tool step is progress (a change or a test that ran, whatever its result). */
export const isProgressTool = (name: string): boolean => PROGRESS_TOOLS.has(name);

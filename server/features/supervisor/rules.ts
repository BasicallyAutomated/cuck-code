/**
 * The supervisor's thresholds and the rules its checks follow. Thresholds are the organisation's or a project's
 * (./thresholds.ts resolves them: project, then organisation, then these defaults). The rules are the checks' own
 * choices, kept in one object so verify-supervisor can break exactly one of them (a mutant) and see its check fail.
 */

/** What counts as stuck. Every duration is in minutes; money in US dollars. */
export interface SupervisorThresholds {
  /** A running session with no events for this long has stalled. */
  readonly stalledMinutes: number;
  /** The same tool call (name and input), or the same error, this many times among the recent steps is a loop. */
  readonly loopRepeats: number;
  /** How many of a session's latest tool steps the loop check reads. */
  readonly loopWindowSteps: number;
  /** A permission prompt unanswered for this long waits on a person who has not seen it. */
  readonly unansweredMinutes: number;
  /** Spend over the burn window at or above this, with no change, test or message in it, burns budget for nothing. */
  readonly burnUsd: number;
  readonly burnWindowMinutes: number;
  /** A queued run not started after this long: the queue is stuck. */
  readonly queueStuckMinutes: number;
  /** How often the cheap model judges a running session (the design's 10 to 15 minutes). */
  readonly judgeEveryMinutes: number;
  /** While a signal persists, the next rung of the ladder is taken this long after the last. */
  readonly escalateAfterMinutes: number;
}

export const DEFAULT_THRESHOLDS: SupervisorThresholds = {
  stalledMinutes: 10,
  loopRepeats: 5,
  loopWindowSteps: 30,
  unansweredMinutes: 15,
  burnUsd: 2,
  burnWindowMinutes: 30,
  queueStuckMinutes: 10,
  judgeEveryMinutes: 12,
  escalateAfterMinutes: 5,
};

/** The bounds a person may set (the schema and the server's clamp share them). */
export const THRESHOLD_BOUNDS: Readonly<Record<keyof SupervisorThresholds, readonly [number, number]>> = {
  stalledMinutes: [1, 1440],
  loopRepeats: [2, 100],
  loopWindowSteps: [4, 500],
  unansweredMinutes: [1, 1440],
  burnUsd: [0.01, 10_000],
  burnWindowMinutes: [5, 1440],
  queueStuckMinutes: [1, 1440],
  judgeEveryMinutes: [10, 15],
  escalateAfterMinutes: [1, 1440],
};

export interface SupervisorRules {
  /** stalled: the gap is measured from the session's LAST event (a mutant measures from now: never a gap). */
  readonly stallFromLastEvent: boolean;
  /** looping: repeats of one call or one error are counted (a mutant counts distinct calls: a loop is one). */
  readonly loopCountsRepeats: boolean;
  /** unanswered_prompt: a prompt's age is from when it was ASKED (a mutant reads when it was decided: never). */
  readonly promptAgeFromAsked: boolean;
  /** budget_burn: only progress INSIDE the burn window counts (a mutant counts all-time progress). */
  readonly burnProgressInWindow: boolean;
  /** queue_stuck: a queued run's wait is compared with the threshold (a mutant never compares it). */
  readonly queueWaitCompared: boolean;
  /** The ladder climbs one rung per escalation interval (a mutant nudges for ever). */
  readonly ladderClimbs: boolean;
  /** stalled: the gap is compared with the threshold, so a busy session is left alone (a mutant flags any gap). */
  readonly leavesHealthyAlone: boolean;
  /** The judgment's verdict is read (a mutant ignores it). */
  readonly readsJudgment: boolean;
  /**
   * A workflow run whose converge loop used every round without settling (`loop.stuck`, A4g.7) is flagged and the
   * workflow held until a person looks (./workflow-loops.ts; a mutant leaves it alone). Optional: absent is on.
   */
  readonly flagsStuckLoops?: boolean;
}

export const SUPERVISOR_RULES: SupervisorRules = {
  stallFromLastEvent: true,
  loopCountsRepeats: true,
  promptAgeFromAsked: true,
  burnProgressInWindow: true,
  queueWaitCompared: true,
  ladderClimbs: true,
  leavesHealthyAlone: true,
  readsJudgment: true,
  flagsStuckLoops: true,
};

/**
 * Tool calls that are progress: a change to the project or a test run (a message is the other kind of progress). This
 * app's agent's tools, and Claude Code's own file changes (a Claude Code turn's steps carry its tool names). A plan put
 * in front of the person (`submit_plan`) is progress too: in Plan mode it is the only change there is.
 */
export const PROGRESS_TOOLS: ReadonlySet<string> = new Set([
  'fs.write',
  'fs.edit',
  'fs.move',
  'fs.delete',
  'git.commit',
  'test.run',
  'Edit',
  'MultiEdit',
  'Write',
  'NotebookEdit',
  'submit_plan',
]);

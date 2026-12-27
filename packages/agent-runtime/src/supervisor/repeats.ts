/**
 * The one repeat detector, pure: the server's supervisor reads a running turn's saved steps with it ("the same
 * todo_write call 5 times in the last 30 steps": server/features/supervisor/checks.ts), and the turn loop's loop
 * breaker reads the turn's own last calls with it as they happen (../loop/loop-breaker.ts). Two calls are the same call
 * when their tool and their input's stable key are equal; the loop breaker also counts a NEARLY identical input (a to-do
 * list rewritten with one word changed, 2026-12-01 "SlingShot Example") and a run of one bookkeeping tool that changes
 * nothing.
 */

/** One tool call as the detector sees it. */
export interface CallSeen {
  readonly name: string;
  /** The input's stable key (`stableKey`), or a digest of it: equal keys are the same input. */
  readonly key: string;
  /** The tool's failure message, or null when it succeeded. */
  readonly error: string | null;
  /** Which of an engine's own subagents made it, or null (absent): the agent itself. */
  readonly by?: string | null;
}

/**
 * Status and wait tools: asking again is waiting (a card not yet answered, a run not yet done), not looping, so the
 * repeat count leaves their successful calls out. Their failures still count.
 */
const POLL_TOOLS: ReadonlySet<string> = new Set([
  'check_approval',
  'get_test_run',
  'get_test_job',
  'get_deploy_job',
  'get_import_job',
  'wait_for_subagent',
  'wait_for_process',
]);

/** JSON with sorted keys: two calls with the same input have the same key, whatever the key order. */
export function stableKey(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${stableKey(inner)}`).join(',')}}`;
}

export interface Repeat {
  readonly what: 'call' | 'error';
  readonly name: string;
  /** An `error` repeat's message. */
  readonly message: string;
  /** The engine's subagent that repeated it, or null: the agent itself. */
  readonly by: string | null;
  readonly times: number;
}

/**
 * Counts each call (and each error) among `steps` and answers the largest repeat. Each agent's repeats are its own:
 * one subagent making a call five times is a loop, five of them making it once each is not. `countRepeats` false is
 * the supervisor's mutant (every call counted once: never a loop).
 */
export function worstRepeat(steps: readonly CallSeen[], countRepeats = true): Repeat | null {
  const counts = new Map<string, Repeat>();
  const count = (key: string, repeat: Omit<Repeat, 'times'>): void => {
    const times = countRepeats ? (counts.get(key)?.times ?? 0) + 1 : 1;
    counts.set(key, { ...repeat, times });
  };
  for (const step of steps) {
    const by = step.by ?? null;
    const agent = JSON.stringify(by);
    if (!POLL_TOOLS.has(step.name) || step.error !== null)
      count(`call:${agent}:${step.name}:${step.key}`, { what: 'call', name: step.name, message: '', by });
    if (step.error !== null)
      count(`error:${agent}:${step.name}:${step.error}`, { what: 'error', name: step.name, message: step.error, by });
  }
  let worst: Repeat | null = null;
  for (const repeat of counts.values()) if (worst === null || repeat.times > worst.times) worst = repeat;
  return worst;
}

/** The words of an input key, counted (an input past 20,000 characters is read up to there). */
function words(key: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of key.slice(0, 20_000).split(/[^A-Za-z0-9_]+/)) {
    if (word !== '') counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return counts;
}

/**
 * Whether two input keys are the same or nearly: equal, or their words overlap at least `ratio` (the Dice share of
 * the words they have in common): a to-do list with an item or two ticked off or reworded is nearly the same list.
 */
export function nearlySame(a: string, b: string, ratio: number): boolean {
  if (a === b) return true;
  const left = words(a);
  const right = words(b);
  let total = 0;
  let shared = 0;
  for (const [word, count] of left) {
    total += count;
    shared += Math.min(count, right.get(word) ?? 0);
  }
  for (const count of right.values()) total += count;
  return total > 0 && (2 * shared) / total >= ratio;
}

/** A call at the end of a turn, as the loop breaker sees it. */
export interface TrailingCall extends CallSeen {
  /** It changed something (a file, the plan). */
  readonly progress: boolean;
  /**
   * Bookkeeping: the agent's own to-do list (the loop breaker's `bookkeepingTools`), which does none of the work.
   * Only such calls count as idle repeats: reading twelve files in a row is work, rewriting a to-do list five times
   * in a row is not.
   */
  readonly bookkeeping: boolean;
  /**
   * A nearly identical input counts as the same (bookkeeping: a to-do list ticked off one item at a time). False for
   * every other call, where only an equal input counts: reading on at the next offset, or a ninth short message to the
   * same chat, is not a repeat of the last.
   */
  readonly near: boolean;
}

export interface TrailingRepeat {
  readonly name: string;
  /** The last calls in a row of this tool with the same (or, `near`, nearly the same) input. */
  readonly sameInput: number;
  /** The last bookkeeping calls in a row of this tool, none of which changed anything. */
  readonly idle: number;
}

/** The run at the end of `calls` (oldest first): how often the last tool was called in a row, alike or idle. */
export function trailingRepeat(calls: readonly TrailingCall[], ratio: number): TrailingRepeat | null {
  const last = calls.at(-1);
  if (last === undefined) return null;
  let sameInput = 0;
  let idle = 0;
  let alike = true;
  let quiet = true;
  for (let at = calls.length - 1; at >= 0 && (alike || quiet); at -= 1) {
    const call = calls[at];
    if (call?.name !== last.name) break;
    alike = alike && (call.key === last.key || (call.near && nearlySame(call.key, last.key, ratio)));
    quiet = quiet && call.bookkeeping && !call.progress;
    if (alike) sameInput += 1;
    if (quiet) idle += 1;
  }
  return { name: last.name, sameInput, idle };
}

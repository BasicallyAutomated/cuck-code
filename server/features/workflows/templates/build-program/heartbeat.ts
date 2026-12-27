/**
 * The Build Program's heartbeat (A4g.13; DESIGN § Build operations, the supervisor): every tick, whether or not anyone
 * is watching, it reads the program's run and decides one thing:
 *
 *  - the run is done: nothing (it reports the close once);
 *  - the run's orchestrator is gone (its process died, or its lease went stale): RESUME it. Every step is safe to
 *    run again, so the new run picks up from what the repository already holds;
 *  - the run stopped on something transient (an outage, an API error, a usage limit): RESUME it once the outage
 *    is over (the probe says so), otherwise wait for the next tick;
 *  - the run stopped on a real failure (a red wave gate, a broken step): FLAG it for a person, never resume blind;
 *  - nothing is running and the program is not done: START it (the next round of work, released by what merged).
 *
 * Pure decisions over ports, so the server's supervisor and a test drive the same code.
 */

export type ProgramStatus = 'none' | 'running' | 'done' | 'failed';

export interface ProgramRun {
  readonly status: ProgramStatus;
  /** The orchestrator's process (null: not started, or not a process this host can see). */
  readonly pid: number | null;
  /** The orchestrator's last beat (ms since the epoch). */
  readonly beatAt: number | null;
  readonly error: string | null;
  /** How many runs the program has taken so far. */
  readonly runs: number;
}

export interface HeartbeatPolicy {
  /** A lease older than this is a dead orchestrator. */
  readonly staleMs: number;
  /** At most this many resumes in a row (a program that dies every time needs a person). */
  readonly maxResumes: number;
}

export const DEFAULT_HEARTBEAT: HeartbeatPolicy = { staleMs: 2 * 60_000, maxResumes: 12 };

/** An error the program may be resumed after: the world was down, not the work wrong. */
export const TRANSIENT_ERROR =
  /\b(outage|usage limit|rate limit(ed)?|overloaded|429|503|529|ECONNRESET|ETIMEDOUT|ECONNREFUSED|socket hang up)\b/i;

export type HeartbeatDecision =
  | { readonly action: 'none'; readonly why: 'done' | 'alive' | 'outage-ongoing' }
  | { readonly action: 'resume'; readonly why: 'dead' | 'stale' | 'transient' | 'not-started' }
  | { readonly action: 'flag'; readonly why: 'failed' | 'too-many-resumes'; readonly detail: string };

export function decide(
  run: ProgramRun,
  now: number,
  alive: (pid: number) => boolean,
  outageOver: boolean,
  policy: HeartbeatPolicy = DEFAULT_HEARTBEAT,
): HeartbeatDecision {
  if (run.status === 'done') return { action: 'none', why: 'done' };
  if (run.runs > policy.maxResumes)
    return { action: 'flag', why: 'too-many-resumes', detail: `the program has run ${String(run.runs)} times` };
  if (run.status === 'none') return { action: 'resume', why: 'not-started' };
  if (run.status === 'running') {
    if (run.pid !== null && !alive(run.pid)) return { action: 'resume', why: 'dead' };
    if (run.beatAt !== null && now - run.beatAt > policy.staleMs) return { action: 'resume', why: 'stale' };
    return { action: 'none', why: 'alive' };
  }
  const error = run.error ?? '';
  if (!TRANSIENT_ERROR.test(error)) return { action: 'flag', why: 'failed', detail: error.slice(0, 500) };
  return outageOver ? { action: 'resume', why: 'transient' } : { action: 'none', why: 'outage-ongoing' };
}

export interface HeartbeatPorts {
  read(): Promise<ProgramRun>;
  alive(pid: number): boolean;
  /** Whether the outage that stopped the run is over (a probe of the provider, the machines). */
  outageOver(): Promise<boolean>;
  resume(why: string): Promise<void>;
  flag(why: string, detail: string): Promise<void>;
  report(line: string): void;
  now(): number;
}

/** One tick: read, decide, act, report what moved. */
export async function heartbeat(
  ports: HeartbeatPorts,
  policy: HeartbeatPolicy = DEFAULT_HEARTBEAT,
): Promise<HeartbeatDecision> {
  const run = await ports.read();
  const transient = run.status === 'failed' && TRANSIENT_ERROR.test(run.error ?? '');
  const decision = decide(
    run,
    ports.now(),
    (pid) => ports.alive(pid),
    transient ? await ports.outageOver() : false,
    policy,
  );
  if (decision.action === 'resume') {
    ports.report(`heartbeat: resuming the build program (${decision.why}, run ${String(run.runs + 1)})`);
    await ports.resume(decision.why);
  } else if (decision.action === 'flag') {
    ports.report(`heartbeat: the build program needs a person (${decision.why})`);
    await ports.flag(decision.why, decision.detail);
  }
  return decision;
}

/** Whether a process is alive on this host (signal 0 sends nothing; a missing process throws). */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

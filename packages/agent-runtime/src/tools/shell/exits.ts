/**
 * Exit notices (backlog no-event-completion-signal, background-tasks-general): a background process this session
 * started (run_command `background`, or a foreground command left running past its grace) that ends is told to the
 * agent without its asking, as one line in the next step's context: "process <id> (<command>) exited <code>".
 *
 * It rides the step boundary (../../loop/boundary.ts: the same `BoundaryFn` that hands over test results and peer
 * messages, at a turn's opening and after each round): `withProcessExits` wraps the host's boundary and, for each
 * process this session still watches, asks the tool host its state once (`proc.read` past the end: no output, only
 * the state). Only during a turn, on the turn's own host, so nothing calls a host a reply has closed. A process whose
 * end the agent already saw (read_process_output or wait_for_process saying it ended, kill_process) is not told again.
 */
import type { BoundaryFn } from '../../loop/boundary.ts';
import type { ToolHostPort } from '../../ports.ts';

/** Watched processes per session, oldest first: procId → its command as the agent gave it. */
const watched = new Map<string, Map<string, string>>();
/** At most this many sessions are remembered (the oldest forgotten), and this many processes per session. */
const MAX_SESSIONS = 500;
const MAX_PER_SESSION = 32;
const COMMAND_CHARS = 80;

/** The command as the notice shows it: one line, cut. */
function shortCommand(command: string): string {
  const line = command.replace(/\s+/g, ' ').trim();
  return line.length > COMMAND_CHARS ? `${line.slice(0, COMMAND_CHARS - 1)}…` : line;
}

/** Remember that `sessionId` started `procId`, so its end is told at a step boundary. */
export function watchProcessExit(sessionId: string, procId: string, command: string): void {
  let mine = watched.get(sessionId);
  if (mine === undefined) {
    if (watched.size >= MAX_SESSIONS) {
      const oldest = watched.keys().next().value;
      if (oldest !== undefined) watched.delete(oldest);
    }
    mine = new Map();
    watched.set(sessionId, mine);
  }
  if (mine.size >= MAX_PER_SESSION) {
    const oldest = mine.keys().next().value;
    if (oldest !== undefined) mine.delete(oldest);
  }
  mine.set(procId, shortCommand(command));
}

/** The agent saw `procId` end (or stopped it): no notice for it. */
export function processExitSeen(sessionId: string, procId: string): void {
  const mine = watched.get(sessionId);
  if (mine === undefined) return;
  mine.delete(procId);
  if (mine.size === 0) watched.delete(sessionId);
}

/** The processes `sessionId` still watches (for a test and a debugger). */
export function watchedProcesses(sessionId: string): readonly string[] {
  return [...(watched.get(sessionId)?.keys() ?? [])];
}

/**
 * One line per watched process of `sessionId` that has ended since it was started, each told once. A host that
 * cannot answer now (cancelled, a timeout) is asked again at the next boundary.
 */
export async function processExitNotices(
  host: ToolHostPort | null,
  sessionId: string,
  signal: AbortSignal,
): Promise<readonly string[]> {
  const mine = watched.get(sessionId);
  if (host === null || mine === undefined || mine.size === 0) return [];
  const checks = [...mine].map(async ([procId, command]): Promise<string | null> => {
    const read = await host
      .call({ tool: 'proc.read', input: { procId, offset: Number.MAX_SAFE_INTEGER, limit: 1 } }, { signal })
      .catch(() => null);
    if (read === null) return null;
    if (!read.ok) {
      if (read.error.code === 'not_found') {
        processExitSeen(sessionId, procId);
        return `process ${procId} (${command}) is gone: the tool host no longer has it (it ended with its host).`;
      }
      if (read.error.code === 'unsupported') processExitSeen(sessionId, procId);
      return null;
    }
    if (read.output.state === 'running') return null;
    processExitSeen(sessionId, procId);
    const how =
      read.output.state === 'killed'
        ? 'was killed'
        : `exited ${read.output.exitCode === null ? 'without an exit code' : String(read.output.exitCode)}`;
    return `process ${procId} (${command}) ${how}; read_process_output reads what it printed.`;
  });
  // One check that throws (a host answering out of shape) costs only its own line, never the boundary.
  const lines = await Promise.all(checks.map((check) => check.catch(() => null)));
  return lines.filter((line): line is string => line !== null);
}

/**
 * The session's boundary with its background processes' exits ahead of what the host hands over: one text block of
 * notice lines, then the host's own. A host boundary that fails still lets the exits through.
 */
export function withProcessExits(host: ToolHostPort | null, inner: BoundaryFn | undefined): BoundaryFn {
  return async (session, signal, after) => {
    const exits = await processExitNotices(host, session.id, signal);
    const notice = exits.length === 0 ? [] : [`[background processes] ${exits.join('\n')}`];
    if (inner === undefined) return notice;
    try {
      return [...notice, ...(await inner(session, signal, after))];
    } catch (error) {
      if (notice.length > 0) return notice;
      throw error;
    }
  };
}

/**
 * `run_command` without `background` (./index.ts), so a turn never blocks on a command that does not end (apphost,
 * 2026-11-25: a foreground `node -e "http.createServer(…).listen()"` held the turn until the person pressed Stop).
 *
 * With no `timeout_ms` of the model's own and a host that runs background processes (`proc.spawn` + `proc.read`), the
 * command starts as a background process and is followed: one that ends within FOREGROUND_GRACE_MS answers as any
 * command does (its exit code and output; stdout and stderr interleaved, in `stdout`); one still running then is LEFT
 * RUNNING, exactly as `background: true` would have started it, and the answer says so: `{ still_running: true,
 * processId, outputSoFar }`. Stop kills it. With `timeout_ms` set (the model asked for a bounded foreground run), or a
 * host without background processes, it is one `cmd.run` as before. Either way its output streams onto the turn
 * (../shared/live-command.ts).
 */
import type { CmdRunOutput } from '@cuckcode/tool-host/protocol';
import type { AgentToolContext, AgentToolResult } from '../types.ts';
import { hostCall } from '../shared/host-call.ts';
import { liveCommand, type LiveCommand, type LiveStatus } from '../shared/live-command.ts';

/** How long a foreground command with no timeout of its own runs before it is left running in the background. */
export const FOREGROUND_GRACE_MS = 30_000;
/** How often a followed process's output is read. */
export const FOLLOW_POLL_MS = 200;
/** The output a still-running answer carries (its tail). */
export const OUTPUT_SO_FAR_CHARS = 4 * 1024;
/** The output a followed command keeps for its answer (its tail; the host's own cap for `cmd.run` is 1 MiB). */
const KEPT_CHARS = 1024 * 1024;

/** What the bounds are (a proof shortens them). */
export const foregroundSeams = {
  graceMs: (): number => FOREGROUND_GRACE_MS,
  /** Followed in the background (always; false, a proof's negative control: one blocking `cmd.run` as before). */
  follow: (): boolean => true,
};

export interface RunInput {
  readonly command: string;
  readonly cwd?: string | undefined;
  readonly timeout_ms?: number | undefined;
}

/** A still-running answer: the process keeps running in the background. */
export interface StillRunning {
  readonly still_running: true;
  readonly processId: string;
  readonly outputSoFar: string;
  /** Pass to read_process_output as `offset` to read on from here. */
  readonly nextOffset: number;
  readonly durationMs: number;
  readonly note: string;
}

/** The card's status for a finished `cmd.run`. */
export function liveStatusOf(
  output: Pick<CmdRunOutput, 'exitCode' | 'termination'>,
): Exclude<LiveStatus, 'running' | 'pending'> {
  if (output.termination === 'timeout') return 'timed_out';
  if (output.termination === 'cancelled') return 'cancelled';
  return output.exitCode === 0 ? 'succeeded' : 'failed';
}

async function canFollow(context: AgentToolContext): Promise<boolean> {
  if (!foregroundSeams.follow() || context.ports.toolHost === null) return false;
  try {
    const hello = await context.ports.toolHost.hello();
    return hello.tools.includes('proc.spawn') && hello.tools.includes('proc.read') && hello.tools.includes('proc.kill');
  } catch {
    return false;
  }
}

const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((done) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        done();
      },
      { once: true },
    );
  });

/** The command, run in the foreground; `CmdRunOutput`-shaped when it ended, `StillRunning` when it did not. */
export async function runForeground(
  context: AgentToolContext,
  input: RunInput,
): Promise<AgentToolResult<CmdRunOutput | StillRunning>> {
  // Followed: the card waits (`pending`) until the host has started it, so the time a gate spends deciding (the
  // reviewer, the person's card) never reads as the command running (2026-11-25, measured: 20 s of "running" before
  // the permission card came).
  // In Plan mode a read-only command runs as one `cmd.run` (the tool host's plan branch starts no process of its own).
  const followed = input.timeout_ms === undefined && context.session.mode !== 'plan' && (await canFollow(context));
  const live = liveCommand(context, input.command, input.cwd ?? '.', { pending: followed });
  if (followed) return follow(context, input, live);
  return runOnce(context, input, live);
}

/** One `cmd.run`, its output streamed onto the turn. */
async function runOnce(
  context: AgentToolContext,
  input: RunInput,
  live: LiveCommand,
): Promise<AgentToolResult<CmdRunOutput>> {
  const ran = await hostCall(
    context,
    'cmd.run',
    {
      command: input.command,
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
      ...(input.timeout_ms === undefined ? {} : { timeoutMs: input.timeout_ms }),
    },
    (event) => {
      if (event.kind === 'output') live.output(event.data);
    },
  );
  if (!ran.ok) {
    live.finish(context.signal.aborted ? 'cancelled' : 'failed', null);
    return ran;
  }
  live.finish(liveStatusOf(ran.value), ran.value.exitCode);
  return ran;
}

async function follow(
  context: AgentToolContext,
  input: RunInput,
  live: LiveCommand,
): Promise<AgentToolResult<CmdRunOutput | StillRunning>> {
  const spawned = await hostCall(context, 'proc.spawn', {
    command: input.command,
    ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
  });
  // The host would not start it as a process of its own (sixteen already running): run it as before. A refusal by
  // the gate is the answer (it decides by the command line, the same for both).
  if (!spawned.ok && spawned.reason === 'failed' && !context.signal.aborted) {
    live.started();
    return runOnce(context, input, live);
  }
  if (!spawned.ok) {
    live.finish(context.signal.aborted ? 'cancelled' : 'failed', null);
    return spawned;
  }
  // Its grace is counted from here: the time the gate took to allow it is not time it ran (it was: a 20 s review left
  // a 15 s command 10 s before it was sent to the background).
  const started = Date.now();
  live.started();
  const procId = spawned.value.procId;
  const host = context.ports.toolHost;
  // Read afresh each time: Stop can come during any await.
  const stopped = (): boolean => context.signal.aborted;
  let offset = 0;
  let kept = '';
  let dropped = 0;
  for (;;) {
    if (context.signal.aborted) {
      // Stop: the command goes with the turn (a call of its own: the turn's signal is already aborted).
      await host
        ?.call({ tool: 'proc.kill', input: { procId, tree: true } }, { signal: new AbortController().signal })
        .catch(() => undefined);
      live.finish('cancelled', null);
      return {
        ok: false,
        reason: 'cancelled_by_person',
        message: 'The person stopped this; the command was stopped. Do not run it again unless they ask.',
      };
    }
    const read = await hostCall(context, 'proc.read', { procId, offset });
    if (!read.ok) {
      live.finish(stopped() ? 'cancelled' : 'failed', null);
      return read;
    }
    const { data, nextOffset, state, exitCode } = read.value;
    dropped += read.value.dropped;
    offset = nextOffset;
    if (data !== '') {
      kept = (kept + data).slice(-KEPT_CHARS);
      live.output(data);
      // More may be waiting already: read on before sleeping (within the grace).
      if (state === 'running' && Date.now() - started < foregroundSeams.graceMs()) continue;
    }
    if (state !== 'running' && data === '') {
      const output: CmdRunOutput = {
        exitCode: state === 'killed' ? null : exitCode,
        signal: null,
        termination: state === 'killed' ? 'cancelled' : 'exit',
        stdout: kept,
        stderr: '',
        truncated: dropped > 0,
        durationMs: Date.now() - started,
      };
      live.finish(liveStatusOf(output), output.exitCode);
      return { ok: true, value: output };
    }
    if (Date.now() - started >= foregroundSeams.graceMs()) {
      live.detach();
      const seconds = String(Math.round(foregroundSeams.graceMs() / 1000));
      return {
        ok: true,
        value: {
          still_running: true,
          processId: procId,
          outputSoFar: kept.slice(-OUTPUT_SO_FAR_CHARS),
          nextOffset: offset,
          durationMs: Date.now() - started,
          note: `still running after ${seconds} s, so it was left running in the background (as with background: true): wait_for_process waits for its exit (never sleep-poll), read_process_output reads more of its output from nextOffset, kill_process stops it. A server or watcher should be started with background: true; a long build should be given timeout_ms.`,
        },
      };
    }
    await sleep(FOLLOW_POLL_MS, context.signal);
  }
}

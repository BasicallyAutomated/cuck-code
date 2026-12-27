/**
 * A running command, live on the turn (2026-11-25, a turn that sits silent while a
 * command runs looks stuck): `run_command` and `run_on_machine` put a `command` card on the reply as the command
 * starts (src/api/contract/agent-parts.ts `CommandPart`, drawn by the UI's CommandCard), send it again with its
 * output's tail and the time it has run as output arrives and every second, and once more when it ends. The card is
 * sent with the same id each time, so it updates in place (server/features/sessions/view.ts).
 */
import type { AgentToolContext } from '../types.ts';

/** How often the card is sent again while the command runs (its elapsed time ticks even with no output). */
export const LIVE_TICK_MS = 1_000;
/** The output tail the card carries (the contract's 8 KiB). */
export const LIVE_TAIL_CHARS = 8 * 1024;

export type LiveStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out';

export interface LiveCommand {
  /** Output as it arrives (stdout and stderr interleaved). */
  output(data: string): void;
  /** The host started it (a card made `pending`): it runs from now, its time counted from here. */
  started(): void;
  /** The command ended: the card's last send. */
  finish(status: Exclude<LiveStatus, 'running' | 'pending'>, exitCode: number | null): void;
  /** Everything kept so far (its tail beyond LIVE_TAIL_CHARS dropped). */
  readonly soFar: string;
  /** When the last output arrived (the start when none has). */
  readonly lastOutputAt: number;
  /** It keeps running past this call (left in the background): the card's last send, still running. */
  detach(): void;
}

let counter = 0;

/**
 * Starts the card for `command`, run in `cwd` (`.`: the project root). `pending`: the host has not started it yet (its
 * gate may still be asking); the card says so until `started`.
 */
export function liveCommand(
  context: Pick<AgentToolContext, 'emitPart'> & { readonly now?: () => number },
  command: string,
  cwd: string,
  options: { readonly pending?: boolean } = {},
): LiveCommand {
  const now = context.now ?? Date.now;
  counter += 1;
  const id = `live-command-${String(now())}-${String(counter)}`;
  let started = now();
  let waiting = options.pending === true;
  let tail = '';
  let lastOutputAt = started;
  let dirty = true;
  let done = false;
  const send = (status: LiveStatus, exitCode: number | null): void => {
    dirty = false;
    context.emitPart({
      type: 'command',
      id,
      command,
      cwd,
      streamId: id,
      status,
      exitCode,
      output: tail,
      durationMs: status === 'pending' ? null : now() - started,
    } as never);
  };
  send(waiting ? 'pending' : 'running', null);
  // A pending card is sent once (nothing about it changes until the host starts it); a running one ticks.
  const timer = setInterval(() => {
    if (!done && !waiting) send('running', null);
  }, LIVE_TICK_MS);
  // Never what keeps a process alive (Node; a browser timer has no unref).
  (timer as unknown as { unref?: () => void }).unref?.();
  let pending: ReturnType<typeof setTimeout> | undefined;
  return {
    started() {
      if (done || !waiting) return;
      waiting = false;
      started = now();
      lastOutputAt = started;
      send('running', null);
    },
    output(data) {
      if (done || data === '') return;
      waiting = false;
      tail = (tail + data).slice(-LIVE_TAIL_CHARS);
      lastOutputAt = now();
      dirty = true;
      // Coalesced: a chatty command sends the card at most every 250 ms between ticks.
      pending ??= setTimeout(() => {
        pending = undefined;
        if (!done && dirty) send('running', null);
      }, 250);
    },
    finish(status, exitCode) {
      if (done) return;
      done = true;
      clearInterval(timer);
      if (pending !== undefined) clearTimeout(pending);
      send(status, exitCode);
    },
    detach() {
      if (done) return;
      done = true;
      clearInterval(timer);
      if (pending !== undefined) clearTimeout(pending);
      send('running', null);
    },
    get soFar() {
      return tail;
    },
    get lastOutputAt() {
      return lastOutputAt;
    },
  };
}

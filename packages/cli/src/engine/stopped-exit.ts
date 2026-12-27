/**
 * `cuck serve` ends the process once its engine has stopped (incident 2026-12-01). The CLI's entry only sets
 * `process.exitCode` and lets the event loop drain, which is right for a command, but an engine that stopped cleanly
 * (turns drained, server closed, database closed) can still leave a handle open: a child it started, a socket, a
 * ref'd timer of a module. The process then lived on with nothing to do until Docker's stop grace ran out and killed
 * it: every self-update restart since 2026-11-29 took 177–212 s, the engine itself having drained in 13 ms. The
 * engine's own SHUTDOWN_GRACE_MS only bounds a stop that hangs; a stop that finished clears it.
 *
 * So after `serve` returns the process exits on its own after a short grace (an unref'd timer: a loop that drains by
 * itself exits first, as before), and says on stderr what was still open, so the next leak is named, not guessed.
 */

/** How long `serve` may take to end once its engine stopped, before the process exits anyway. */
export const SERVE_EXIT_GRACE_MS = 2_000;

export interface StoppedExitSeams {
  readonly graceMs?: number;
  readonly exit?: (code: number) => void;
  readonly stderr?: { write(text: string): unknown };
  /** What keeps the loop alive (default `process.getActiveResourcesInfo`). */
  readonly resources?: () => readonly string[];
  readonly setTimer?: (run: () => void, ms: number) => { unref?: () => unknown };
}

/** `Timeout ×3, ChildProcess, TCPSocketWrap`: the open handles, counted, in a stable order. */
export function describeResources(resources: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const name of resources) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, n]) => (n === 1 ? name : `${name} ×${String(n)}`))
    .join(', ');
}

/** Arms the exit after `serve` returned with `code`: unref'd, so a process that ends by itself is not held. */
export function exitOnceServeStopped(code: number, seams: StoppedExitSeams = {}): void {
  const exit = seams.exit ?? ((c: number) => process.exit(c));
  const stderr = seams.stderr ?? process.stderr;
  const resources = seams.resources ?? (() => process.getActiveResourcesInfo());
  const setTimer = seams.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const timer = setTimer(() => {
    const open = describeResources(resources());
    stderr.write(
      `serve: the engine stopped but the process was still held open (${open || 'nothing named'}): exiting\n`,
    );
    exit(code);
  }, seams.graceMs ?? SERVE_EXIT_GRACE_MS);
  timer.unref?.();
}

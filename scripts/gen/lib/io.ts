/**
 * Output for the generators. `pnpm new:component X | head` closes the pipe early: Node then reports EPIPE as an
 * uncaught error and the run dies half-way. Every generator calls `guardPipes()` first, so a closed stdout/stderr
 * only silences the output: the run still finishes its work (files are written before the summary is printed).
 */
let guarded = false;

/** A closed reader (EPIPE) silences the stream instead of crashing the run; other stream errors still throw. */
export function guardPipes(): void {
  if (guarded) return;
  guarded = true;
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EPIPE' || error.code === 'ERR_STREAM_DESTROYED') return;
      throw error;
    });
  }
}

/** Writes one line to stdout (silently dropped once the reader has gone). */
export function out(line: string): void {
  if (process.stdout.writable) process.stdout.write(`${line}\n`);
}

/** The standard `main` wrapper: guards the pipes, runs, and reports a failure as `<tool>: <message>`, exit code 1. */
export function runMain(tool: string, main: (argv: readonly string[]) => Promise<void>): void {
  guardPipes();
  main(process.argv.slice(2)).catch((error: unknown) => {
    if (process.stderr.writable) {
      process.stderr.write(`${tool}: ${error instanceof Error ? error.message : String(error)}\n`);
    }
    process.exitCode = 1;
  });
}

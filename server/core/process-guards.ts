/**
 * The engine never dies of a promise nobody awaited (2026-11-25, apphost: the database guard's 10 s timeout rejected a
 * query whose caller had not attached a handler, Node treated it as fatal, and the container restarted 8 times in a day,
 * every running reply with it). An unhandled rejection is logged with its stack, as JSON on stderr like the engine's
 * other lines, and the engine keeps serving: the request or job that caused it already failed; the process must not.
 */
let installed = false;

export function keepRunningOnUnhandledRejections(
  write: (line: string) => void = (line) => process.stderr.write(line),
): void {
  if (installed) return;
  installed = true;
  process.on('unhandledRejection', (reason: unknown) => {
    const err =
      reason instanceof Error
        ? { type: reason.name, message: reason.message, stack: reason.stack }
        : { type: typeof reason, message: String(reason) };
    write(
      `${JSON.stringify({ level: 50, time: Date.now(), msg: 'unhandled rejection (the engine keeps running)', err })}\n`,
    );
  });
}

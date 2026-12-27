/**
 * Who a lock names: a process id plus what tells a reused id apart from the process that took the lock.
 *
 *  - Linux: the process's start time in clock ticks since boot (`/proc/<pid>/stat`, field 22), read raw. The holder
 *    reads its own at lock time; a checker reads the pid's now. A different value is another process that got the
 *    same id after the holder died (or was SIGKILLed).
 *  - Elsewhere (Windows): no start time is read (`null`). A pid that is alive is then trusted only once its engine
 *    answers its attach file with its token (./engine.ts); a pid nobody answers for past the boot grace is stale.
 */
import { readFileSync } from 'node:fs';

/** The process's start time as the OS records it, or null where this platform gives none. */
export function processStartOf(pid: number, platform: NodeJS.Platform = process.platform): string | null {
  if (platform !== 'linux') return null;
  try {
    const stat = readFileSync(`/proc/${String(pid)}/stat`, 'utf8');
    // The command name (field 2) is in parentheses and may hold spaces or ')': the fields after it start past the
    // LAST ')'. Field 3 is then the first; start time is field 22, so index 19 of the rest.
    const rest = stat
      .slice(stat.lastIndexOf(')') + 2)
      .trim()
      .split(/\s+/);
    const start = rest[19];
    return start !== undefined && /^\d+$/.test(start) ? start : null;
  } catch {
    return null;
  }
}

/** Whether a process with this id exists (EPERM: it does, as another user). */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

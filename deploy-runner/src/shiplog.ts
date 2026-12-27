/**
 * The ship log: one append-only text file per target (`<shipLogDir>/<target>-ship.log`), every step and its outcome,
 * readable with `tail -f` when nothing else is up. The journal holds the same lines per job.
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export interface ShipLog {
  write(targetId: string, jobId: string, line: string): void;
}

export function fileShipLog(dir: string, now: () => Date = () => new Date()): ShipLog {
  mkdirSync(dir, { recursive: true });
  return {
    write(targetId, jobId, line) {
      const flat = line.replace(/\r?\n/g, '\n    ');
      appendFileSync(join(dir, `${targetId}-ship.log`), `${now().toISOString()} [${jobId.slice(0, 8)}] ${flat}\n`, {
        mode: 0o640,
      });
    },
  };
}

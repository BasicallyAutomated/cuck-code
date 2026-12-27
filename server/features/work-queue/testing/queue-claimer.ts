/**
 * A second worker on the local app's database (../verify-local-queue.test.ts, "two workers race one job"): its own
 * process, its own SQLite connection to the app's `cuck.db`, the queue's real claim (../store.ts). It prints `ready`,
 * claims when it reads `go` on stdin and prints what it got as one JSON line.
 *
 *   node queue-claimer.ts <db file> <holder>           the real claim: one `update … returning`
 *   node queue-claimer.ts <db file> <holder> --naive   MUTANT: read the next run, wait for `go2`, then take it by id
 *                                                      with no state check (two workers both take the same run)
 */
import { createInterface } from 'node:readline';
import { openSqlite } from '../../../core/db/sqlite.ts';
import { workQueueDb } from '../repo.ts';
import { PgWorkQueue } from '../store.ts';

const [file, holder, flag] = process.argv.slice(2);
if (file === undefined || holder === undefined) throw new Error('usage: queue-claimer.ts <db file> <holder> [--naive]');
const naive = flag === '--naive';
const LEASE_MS = 60_000;

const handle = openSqlite(file);
const queue = new PgWorkQueue(handle.db, () => new Date());
const lines = createInterface({ input: process.stdin });
const next = (): Promise<string> =>
  new Promise((resolve) => {
    lines.once('line', resolve);
  });

process.stdout.write('ready\n');
await next();
let claimed: string | null;
if (naive) {
  const db = workQueueDb(handle.db);
  const candidate = await db
    .selectFrom('work_runs')
    .select('id')
    .where('state', 'in', ['queued', 'resumed'])
    .orderBy('priority', 'desc')
    .orderBy('enqueued_at')
    .limit(1)
    .executeTakeFirst();
  process.stdout.write('selected\n');
  await next();
  const row =
    candidate === undefined
      ? undefined
      : await db
          .updateTable('work_runs')
          .set({ state: 'running', holder, lease_expires_at: new Date(Date.now() + LEASE_MS), updated_at: new Date() })
          .where('id', '=', candidate.id)
          .returning('id')
          .executeTakeFirst();
  claimed = row?.id ?? null;
} else {
  claimed = (await queue.claim(holder, LEASE_MS))?.id ?? null;
}
process.stdout.write(`${JSON.stringify({ holder, claimed })}\n`);
lines.close();
await handle.close();

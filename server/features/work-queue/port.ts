/** The runtime's `QueuePort` (packages/agent-runtime/src/contract/queue.ts) over the old hosted database queue (./store.ts). */
import type { QueuedRun, QueuePort, RunLease } from '@cuckcode/agent-runtime';
import { toQueuedRun, type RunOwner, type WorkRunRow } from './repo.ts';
import { RunStateRefused, type PgWorkQueue } from './store.ts';

const leaseOf = (row: WorkRunRow): RunLease => ({
  runId: row.id,
  holder: row.holder ?? '',
  expiresAt: row.lease_expires_at?.getTime() ?? 0,
});

/** The port as `owner` sees it: what it enqueues runs as them; the rest is the queue's, whoever asks. */
export function queuePortOf(queue: PgWorkQueue, owner: RunOwner): QueuePort {
  const run = (row: WorkRunRow): QueuedRun => toQueuedRun(row);
  return {
    enqueue: async (request) => run(await queue.enqueue({ ...request, owner })),
    claim: async (holder, options) => {
      const row = await queue.claim(holder, options.leaseMs);
      return row === null ? null : { run: run(row), lease: leaseOf(row) };
    },
    heartbeat: (held, options) => queue.heartbeat(held, options.leaseMs, options.checkpoint),
    park: async (held, reason) => run(await queue.park(held, reason)),
    resume: async (runId) => {
      const row = await queue.resume(runId);
      if (row === null) throw new RunStateRefused('done', 'resumed');
      return run(row);
    },
    complete: async (held) => run(await queue.complete(held)),
    fail: async (held, error) => run(await queue.fail(held, error)),
    get: async (runId) => {
      const row = await queue.get(runId);
      return row === null ? null : run(row);
    },
    list: async (filter) => (await queue.list(filter)).map(run),
    recover: (now) => queue.recover(new Date(now)),
  };
}

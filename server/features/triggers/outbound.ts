/**
 * Outgoing signed webhooks (A2b.5): one `automation_deliveries` row per output, attempted by the `triggers.deliver`
 * job. Every attempt is signed afresh (the trigger's secret, a new `webhook-timestamp`, the SAME `webhook-id`, so a
 * receiver dedupes on it). A 2xx is `delivered`; anything else waits `retryDelaysMs[n - 1]` after attempt n and is
 * tried again, and after the last delay the delivery is `failed`. Each attempt claims the row by its attempt count
 * (compare-and-swap) before sending it, so the job's own at-least-once retries never send one attempt twice.
 */
import { enqueue } from '../../core/jobs/queue.ts';
import type { AppServices } from '../../core/module.ts';
import { SafeFetchError } from '../../core/net/safe-fetch.ts';
import { openSecret } from '../../core/webhooks/signing.ts';
import { triggersDb, type DeliveryRow } from './repo.ts';
import { signOutgoing } from './signing.ts';
import { triggersOf } from './state.ts';
import { secretFor } from '../../core/secrets/app-keys.ts';

export const DELIVER_JOB = 'triggers.deliver';

export type DeliveryOutcome = 'delivered' | 'retrying' | 'failed' | 'skipped';

const ERROR_LIMIT = 500;

/** Makes the next attempt of delivery `deliveryId`, if it is still pending; system scope (a job). */
export async function deliverOnce(services: AppServices, deliveryId: string): Promise<DeliveryOutcome> {
  const db = triggersDb(services.db);
  const delivery = await db
    .selectFrom('automation_deliveries')
    .selectAll()
    .where('id', '=', deliveryId)
    .executeTakeFirst();
  if (delivery?.state !== 'pending') return 'skipped';
  const trigger = await db
    .selectFrom('automation_triggers')
    .select(['secret_sealed'])
    .where('id', '=', delivery.trigger_id)
    .executeTakeFirst();
  const secret =
    trigger === undefined ? null : openSecret(secretFor(services.config, 'webhooks'), trigger.secret_sealed);
  const config = triggersOf(services);
  const attempt = delivery.attempts + 1;
  // The attempt is claimed BEFORE it is sent: a second job for the same attempt finds the count moved and stops.
  const claimed = await db
    .updateTable('automation_deliveries')
    .set({ attempts: attempt, updated_at: services.now() })
    .where('id', '=', delivery.id)
    .where('state', '=', 'pending')
    .where('attempts', '=', delivery.attempts)
    .executeTakeFirst();
  if (claimed.numUpdatedRows === 0n) return 'skipped';
  let status: number | null = null;
  let error: string | null = null;
  if (secret === null) {
    error = 'the signing secret cannot be read';
  } else {
    try {
      const answer = await config.sender({
        url: delivery.url,
        headers: (config.decide?.sign ?? signOutgoing)(secret, delivery.id, delivery.body, services.now().getTime()),
        body: delivery.body,
      });
      status = answer.status;
    } catch (failure) {
      error = failure instanceof SafeFetchError ? failure.code : failure instanceof Error ? failure.message : 'failed';
    }
  }
  const delivered = status !== null && status >= 200 && status < 300;
  const delay = config.retryDelaysMs[attempt - 1];
  const outcome: DeliveryOutcome = delivered
    ? 'delivered'
    : delay === undefined || secret === null
      ? 'failed'
      : 'retrying';
  const now = services.now();
  const next = outcome === 'retrying' && delay !== undefined ? new Date(now.getTime() + delay) : null;
  await db
    .updateTable('automation_deliveries')
    .set({
      state: outcome === 'retrying' ? 'pending' : outcome,
      last_status: status,
      last_error: error?.slice(0, ERROR_LIMIT) ?? (delivered ? null : `answered ${String(status)}`),
      next_attempt_at: next,
      updated_at: now,
    })
    .where('id', '=', delivery.id)
    .where('attempts', '=', attempt)
    .execute();
  if (next !== null) {
    const dedupeKey = `${DELIVER_JOB}:${deliveryId}:${String(attempt + 1)}`;
    await enqueue(services.db, DELIVER_JOB, { deliveryId }, { runAt: next, dedupeKey });
  }
  return outcome;
}

export const deliveryHost = (row: Pick<DeliveryRow, 'url'>): string => {
  try {
    return new URL(row.url).host;
  } catch {
    return '';
  }
};

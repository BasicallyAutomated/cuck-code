/**
 * While an organisation's trip is open, its queued work parks at its claim: the queue's own park check (cc28) is
 * wrapped, through `configureWorkQueue`, with one more question. The run waits `waiting_on_person` on the first
 * admin's inbox item (the resume sweep leaves such runs alone); resuming the organisation resumes it.
 */
import type { ParkReason } from '@cuckcode/agent-runtime';
import type { AppServices } from '../../core/module.ts';
import type { ParkCheck } from '../work-queue/park.ts';
import { jsonOf } from './repo.ts';
import { openTrip } from './service.ts';

export function withTripwireHold(services: AppServices, inner: ParkCheck): ParkCheck {
  return async (row): Promise<ParkReason | null> => {
    if (row.org_id !== null) {
      const trip = await openTrip(services, row.org_id);
      if (trip !== null)
        return { kind: 'waiting_on_person', attentionId: jsonOf(trip.attention_ids)[0] ?? trip.id, personId: null };
    }
    return inner(row);
  };
}

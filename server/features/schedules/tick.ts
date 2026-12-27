/**
 * The schedules' tick (A5.5), when the server is ready and every `tickMs`: each enabled schedule fires for its latest
 * passed slot if it has not yet (./service.ts › `tickSchedules`, over ./store.ts). After downtime the first tick fires
 * a schedule once, for the latest slot only. System scope, on purpose: it settles every person's schedules, and each
 * run is queued AS its person.
 */
import type { AppServices } from '../../core/module.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { tickSchedules, type QueuedScheduleRun } from './service.ts';
import { fireDueTimers } from './timers.ts';
import { schedulesOf } from './state.ts';
import { scheduleDeps } from './store.ts';

export async function tickSchedulesNow(services: AppServices): Promise<readonly QueuedScheduleRun[]> {
  const now = services.now().getTime();
  const queued = await tickSchedules(scheduleDeps(services, schedulesOf(services).decide), now);
  // A chat's timers that are due queue their turns in their chats (./timers.ts).
  const timers = await fireDueTimers(services, now).catch((error: unknown) => {
    services.log.warn({ err: error }, 'schedules: the chat timers were not fired');
    return 0;
  });
  if (queued.length > 0 || timers > 0) void workQueueOf(services).runner?.tick();
  return queued;
}

/**
 * An import's live progress as a realtime event (A2d.1): `code.import.updated` names the job to the person who started
 * it, each time an item moves on (a phase, its counts, a failure) and when the job ends, so the Import screen reads it
 * again instead of waiting for its poll. At most one event per job per `PROGRESS_MS` while it runs (the last change
 * always goes out, after the window); the job's end goes out at once. Heartbeats are not progress and send nothing.
 * Ephemeral: a client that was away re-reads the job (`realtime.resync`), the screen's poll stays the fallback.
 */
import type { AppServices } from '../../core/module.ts';

export const PROGRESS_MS = 500;

interface Pending {
  timer: NodeJS.Timeout | null;
  last: number;
}

const pending = new WeakMap<AppServices, Map<string, Pending>>();

function send(services: AppServices, importId: string, userId: string): void {
  services.hooks
    .publishRealtime(services.db, { users: [userId] }, { type: 'code.import.updated', importId }, { ephemeral: true })
    .catch((error: unknown) => {
      services.log.warn({ err: error, importId }, 'imports: a progress event was not sent');
    });
}

/** The job `importId` of `userId` changed; `final`: it ended (sent at once, nothing left pending). */
export function importChanged(services: AppServices, importId: string, userId: string, final = false): void {
  let jobs = pending.get(services);
  if (jobs === undefined) {
    jobs = new Map();
    pending.set(services, jobs);
  }
  const entry = jobs.get(importId) ?? { timer: null, last: 0 };
  jobs.set(importId, entry);
  if (final) {
    if (entry.timer !== null) clearTimeout(entry.timer);
    jobs.delete(importId);
    send(services, importId, userId);
    return;
  }
  if (entry.timer !== null) return;
  const wait = entry.last + PROGRESS_MS - Date.now();
  if (wait <= 0) {
    entry.last = Date.now();
    send(services, importId, userId);
    return;
  }
  entry.timer = setTimeout(() => {
    entry.timer = null;
    entry.last = Date.now();
    send(services, importId, userId);
  }, wait);
  entry.timer.unref();
}

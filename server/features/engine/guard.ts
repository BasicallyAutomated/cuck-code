/**
 * The server's one memory guard (A2b.17): every agent this server process runs (the old hosted build's sessions and their
 * crews) is admitted through the same queue, so the count and the room are the whole process's, not one request's.
 * Made on first use and read on the guard's own files; the boot line says whether the engine is held by a capped
 * group, and warns when it is not.
 *
 * The session service (cc55's server/features/sessions/service.ts) adopts it with one line per runtime:
 *   runtimeFor(…)                       →  admittedRuntime(runtimeFor(…), (await engineGuardOf(services)).admission, sessionAdmission(services))
 *   the crew's runtimeFor(…)            →  admittedRuntime(runtimeFor(…), guard.admission, { ...sessionAdmission(services), child: true })
 */
import type { AppServices } from '../../core/module.ts';
import {
  createMemoryGuard,
  holdText,
  type MemoryGuard,
  type MemoryGuardOptions,
} from '../../core/memory-guard/index.ts';
import type { AdmittedOptions } from './admitted.ts';

const guards = new WeakMap<AppServices, Promise<MemoryGuard>>();

/** The process's guard, made once (its group read at the first call). */
export function engineGuardOf(services: AppServices, options: MemoryGuardOptions = {}): Promise<MemoryGuard> {
  let guard = guards.get(services);
  if (guard === undefined) {
    const log = services.log.child({ component: 'engine-memory' });
    guard = createMemoryGuard({
      ...options,
      warn: (message, group) => {
        log.warn({ group: group.path, maxBytes: group.maxBytes, swapMaxBytes: group.swapMaxBytes }, message);
      },
      onError: (error) => {
        log.warn({ err: error }, 'engine memory: a reading failed');
      },
    }).then((made) => {
      if (made.group.problem === null)
        log.info(
          { group: made.group.path, maxBytes: made.group.maxBytes },
          'engine memory: held by a capped group with no swap',
        );
      return made;
    });
    guards.set(services, guard);
  }
  return guard;
}

/** What a server session's turns report while they wait (the log; the Code tab reads the same status). */
export function sessionAdmission(services: AppServices): AdmittedOptions {
  const log = services.log.child({ component: 'engine-memory' });
  return {
    label: (sessionId) => `session ${sessionId}`,
    priority: 10,
    onWait: (sessionId, queued) => {
      log.info(
        { sessionId, position: queued.position, reason: queued.reason },
        queued.reason === null
          ? 'engine memory: an agent waits'
          : `engine memory: an agent waits: ${holdText(queued.reason)}`,
      );
    },
    onStart: (sessionId, waitedMs, heldFor) => {
      if (heldFor !== null) log.info({ sessionId, waitedMs }, 'engine memory: a waiting agent started');
    },
  };
}

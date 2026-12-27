/**
 * The timer tools' host side (agent-runtime's tools/timers; ./timers.ts): a chat's agent sets, lists and cancels ITS
 * chat's timers, as the chat's person. A worker's timers are its parent chat's to set: a worker is refused.
 */
import type { AgentSession } from '@cuckcode/agent-runtime';
import type { TimerAccess } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { cancelTimer, listTimers, setTimer } from './timers.ts';

const WORKER = 'a worker sets no timers: its parent chat does (ask it, or report back and let it check on you)';

export function timerAccess(services: AppServices, principal: Principal): TimerAccess {
  const isWorker = (session: AgentSession) => session.parentId !== null;
  return {
    async set(session, request) {
      if (isWorker(session)) return { ok: false, reason: WORKER };
      const made = await setTimer(services, {
        sessionId: session.id,
        userId: principal.userId,
        orgId: principal.org?.id ?? null,
        projectId: session.projectId,
        ...request,
      });
      return made.ok ? { ok: true, value: made.timer } : made;
    },
    async list(session) {
      if (isWorker(session)) return { ok: false, reason: WORKER };
      return { ok: true, value: await listTimers(services, session.id) };
    },
    async cancel(session, id) {
      if (isWorker(session)) return { ok: false, reason: WORKER };
      return (await cancelTimer(services, session.id, id))
        ? { ok: true, value: { cancelled: id } }
        : { ok: false, reason: `this chat has no running timer ${id}: list_timers shows its timers` };
    },
  };
}

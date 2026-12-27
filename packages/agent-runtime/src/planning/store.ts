/** Where plans live while a session runs. A host persists them with the project (`<data folder>/plans/`); tests use memory. */
import { planEnded } from './policy.ts';
import type { PlanRecord } from './types.ts';

export interface PlanStore {
  /** The session's open plan (the newest neither `done` nor `closed`), or null. */
  current(sessionId: string): Promise<PlanRecord | null>;
  /** The session's newest plan whatever its status (a finished plan too: the task's end reads it). */
  latest(sessionId: string): Promise<PlanRecord | null>;
  save(plan: PlanRecord): Promise<void>;
  /** Every version's record for the decision log, newest last. */
  history(sessionId: string): Promise<readonly PlanRecord[]>;
}

export function memoryPlanStore(): PlanStore {
  const bySession = new Map<string, PlanRecord[]>();
  return {
    current(sessionId) {
      const list = bySession.get(sessionId) ?? [];
      return Promise.resolve([...list].reverse().find((plan) => !planEnded(plan.status)) ?? null);
    },
    latest: (sessionId) => Promise.resolve((bySession.get(sessionId) ?? []).at(-1) ?? null),
    save(plan) {
      const list = bySession.get(plan.sessionId) ?? [];
      const at = list.findIndex((entry) => entry.id === plan.id);
      if (at < 0) list.push(plan);
      else list[at] = plan;
      bySession.set(plan.sessionId, list);
      return Promise.resolve();
    },
    history: (sessionId) => Promise.resolve(bySession.get(sessionId) ?? []),
  };
}

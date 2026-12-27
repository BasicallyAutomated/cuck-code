/**
 * The supervisor's one co-editing call (A4g.9; ../co-editing/sharing-policy.ts): when it splits a feature's work
 * between agents, the parts that touch the same file for that feature share its live copy (2–3 agents, never a 4th,
 * never another feature) instead of separate lanes that would collide at merge. The supervisor never edits a shared
 * copy itself. Null while the co-editing module does not run in this app.
 */
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import type { PlanPart, SharingPlan } from '../co-editing/sharing-policy.ts';
import { coEditingOf } from '../co-editing/workspace.ts';

export function shareSplitWork(
  services: AppServices,
  projectId: string,
  parts: readonly PlanPart[],
  space?: string,
): SharingPlan | null {
  if (!moduleRuns(services, 'co-editing')) return null;
  return coEditingOf(services).service.share(projectId, parts, space);
}

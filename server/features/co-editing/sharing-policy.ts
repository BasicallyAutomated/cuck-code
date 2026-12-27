/**
 * When agents share one file (A4g.9; DESIGN § The supervisor, § Lanes): the supervisor's rule, as data and pure
 * functions, so its hook stays one call (`planSharing` when it splits a feature's work, `admit` when an agent opens a
 * shared file). The supervisor reaches it through `CoEditSharingPort` (./service.ts) and never edits a shared copy
 * itself.
 *
 *  - Two or three agents working on ONE feature may share one file: parts of a plan that touch the same file for the
 *    same feature become one share group instead of separate lanes that would collide at merge.
 *  - Never more than three on one file: the fourth is refused (`too_many`) and waits or takes its own lane.
 *  - A file shared for one feature is not joined by an agent working on another (`other_feature`).
 *  - One part on a file shares nothing (`solo`): it edits in its own lane as before.
 */

export const MIN_AGENTS_PER_FILE = 2;
export const MAX_AGENTS_PER_FILE = 3;

export type SharingRefusal = 'too_many' | 'other_feature' | 'solo';

export type Admission =
  { readonly ok: true } | { readonly ok: false; readonly reason: SharingRefusal; readonly message: string };

/** A shared file as the policy sees it. */
export interface ShareState {
  readonly featureId: string;
  readonly agents: readonly string[];
}

/** Whether `agentId`, working on `featureId`, may join the file now. */
export function admit(state: ShareState | null, featureId: string, agentId: string): Admission {
  if (state === null || state.agents.includes(agentId)) return { ok: true };
  if (state.featureId !== featureId) {
    return {
      ok: false,
      reason: 'other_feature',
      message: `this file is shared for ${state.featureId}; agents on another feature use their own lane`,
    };
  }
  if (state.agents.length >= MAX_AGENTS_PER_FILE) {
    return {
      ok: false,
      reason: 'too_many',
      message: `${String(MAX_AGENTS_PER_FILE)} agents already share this file; wait for one to leave or take a lane`,
    };
  }
  return { ok: true };
}

/** One part of a split plan: an agent, its feature and the files it expects to change. */
export interface PlanPart {
  readonly agentId: string;
  readonly featureId: string;
  readonly files: readonly string[];
}

export interface ShareGroup {
  readonly path: string;
  readonly featureId: string;
  /** The agents that share it, in plan order (2 or 3). */
  readonly agents: readonly string[];
}

export interface SharingPlan {
  readonly groups: readonly ShareGroup[];
  /** Parts kept off a group, with why (the fourth agent on a file is `too_many`). */
  readonly refused: readonly { readonly path: string; readonly agentId: string; readonly reason: SharingRefusal }[];
}

/**
 * The share groups of a split plan: every file two or more parts of ONE feature touch. The first three parts (plan
 * order) share it; later ones are refused for that file. Files touched by parts of different features are not shared
 * across features (each feature's parts group on their own; the lanes' path claims warn about the rest).
 */
export function planSharing(parts: readonly PlanPart[]): SharingPlan {
  const byFile = new Map<string, Map<string, string[]>>();
  for (const part of parts) {
    for (const file of new Set(part.files)) {
      const features = byFile.get(file) ?? new Map<string, string[]>();
      const agents = features.get(part.featureId) ?? [];
      if (!agents.includes(part.agentId)) agents.push(part.agentId);
      features.set(part.featureId, agents);
      byFile.set(file, features);
    }
  }
  const groups: ShareGroup[] = [];
  const refused: SharingPlan['refused'][number][] = [];
  for (const [path, features] of [...byFile].sort(([a], [b]) => a.localeCompare(b))) {
    for (const [featureId, agents] of features) {
      if (agents.length < MIN_AGENTS_PER_FILE) continue;
      groups.push({ path, featureId, agents: agents.slice(0, MAX_AGENTS_PER_FILE) });
      for (const agentId of agents.slice(MAX_AGENTS_PER_FILE)) refused.push({ path, agentId, reason: 'too_many' });
    }
  }
  return { groups, refused };
}

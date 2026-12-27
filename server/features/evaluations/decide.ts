/**
 * Evaluations' pure decisions: where each model sits (its placement), which models a change re-runs, and whether a
 * score is trusted or held. No I/O, so the verifier can break exactly one of them (server/features/evaluations
 * verify).
 *
 *   placement  per model: its tier, the ladder entries naming it (with their effort) and its position in each role's
 *              chain. A model's placement changing (a chain reordered, a ladder entry added, a tier moved) re-runs it
 *   verdict    trusted when the score reaches the TRUSTED SCORE: the best score among the other trusted models of its
 *              tier on the same suite, and its own last trusted score; with neither, the suite's floor. Below it:
 *              held, and a held model is not routed until a person accepts it
 */
import type { Catalogue, Chain, Ladder, LadderEffort, Tier } from '@cuckcode/model-routing';
import type { EvalTrigger, EvalVerdict } from './repo.ts';

/** The score a model needs when there is no trusted one to compare with. */
export const SUITE_FLOOR = 0.6;

export interface Placement {
  readonly tier: Tier | null;
  /** `<entry id>@<effort>`, in list order. */
  readonly ladder: readonly string[];
  /** `<role>[/<feature key>]#<position>`, sorted. */
  readonly chains: readonly string[];
}

export function placementsOf(ladder: Ladder, chains: readonly Chain[], catalogue: Catalogue): Map<string, Placement> {
  const out = new Map<string, { tier: Tier | null; ladder: string[]; chains: string[] }>();
  const at = (modelId: string) => {
    const found = out.get(modelId);
    if (found !== undefined) return found;
    const fresh = { tier: catalogue.get(modelId)?.tier ?? null, ladder: [], chains: [] };
    out.set(modelId, fresh);
    return fresh;
  };
  for (const entry of ladder.entries) at(entry.modelId).ladder.push(`${entry.id}@${entry.effort}`);
  for (const chain of chains) {
    const name = chain.featureKey === null ? chain.role : `${chain.role}/${chain.featureKey}`;
    chain.entries.forEach((entry, index) => {
      at(entry.modelId).chains.push(`${name}#${String(index)}`);
    });
  }
  return new Map([...out].map(([modelId, value]) => [modelId, { ...value, chains: [...value.chains].sort() }]));
}

export const placementKey = (placement: Placement): string => JSON.stringify(placement);

/** The effort a model is evaluated at: its first ladder entry's, else none (the vendor's default). */
export function effortOf(placement: Placement): LadderEffort | null {
  const first = placement.ladder[0];
  if (first === undefined) return null;
  const effort = first.slice(first.lastIndexOf('@') + 1);
  return effort === 'low' || effort === 'medium' || effort === 'high' || effort === 'max' ? effort : null;
}

export interface StoredStanding {
  readonly placement: string;
  readonly suiteVersion: string;
}

/** The models a change re-runs, and why: new, a suite or tier change, its chain positions, its ladder entries. */
export function changedModels(
  placements: ReadonlyMap<string, Placement>,
  stored: ReadonlyMap<string, StoredStanding>,
  suiteVersion: string,
): { readonly modelId: string; readonly trigger: EvalTrigger }[] {
  const changed: { modelId: string; trigger: EvalTrigger }[] = [];
  for (const [modelId, placement] of placements) {
    const before = stored.get(modelId);
    if (before === undefined) {
      changed.push({ modelId, trigger: 'new-model' });
      continue;
    }
    if (before.suiteVersion !== suiteVersion) {
      changed.push({ modelId, trigger: 'catalogue-changed' });
      continue;
    }
    if (before.placement === placementKey(placement)) continue;
    const old = parsePlacement(before.placement);
    const trigger: EvalTrigger =
      old?.tier !== placement.tier
        ? 'catalogue-changed'
        : JSON.stringify(old.chains) !== JSON.stringify(placement.chains)
          ? 'chain-changed'
          : 'ladder-changed';
    changed.push({ modelId, trigger });
  }
  return changed.sort((a, b) => a.modelId.localeCompare(b.modelId));
}

function parsePlacement(text: string): Placement | null {
  try {
    const value = JSON.parse(text) as Partial<Placement>;
    return Array.isArray(value.ladder) && Array.isArray(value.chains)
      ? { tier: value.tier ?? null, ladder: value.ladder, chains: value.chains }
      : null;
  } catch {
    return null;
  }
}

export interface TrustedScore {
  readonly modelId: string;
  readonly tier: Tier | null;
  readonly score: number;
  readonly suiteVersion: string;
}

/** Whether a score is trusted, and the trusted score it was held to (null: the floor applied). */
export function verdictOf(
  modelId: string,
  tier: Tier | null,
  score: number,
  trusted: readonly TrustedScore[],
  suiteVersion: string,
): { readonly verdict: EvalVerdict; readonly baseline: number | null } {
  const comparable = trusted.filter(
    (row) => row.suiteVersion === suiteVersion && (row.modelId === modelId || (tier !== null && row.tier === tier)),
  );
  const baseline = comparable.length === 0 ? null : Math.max(...comparable.map((row) => row.score));
  return { verdict: score >= (baseline ?? SUITE_FLOOR) ? 'trusted' : 'held', baseline };
}

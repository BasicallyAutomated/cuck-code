/**
 * Budgets and roll-ups over the crew's tree (A2.6). A subagent's spend is its own calls plus every subagent below it;
 * its money budget is its own cap if the spec set one, and never more than what its parent has left (a `null` cap
 * means "the parent's remaining budget"). Steps and wall time are its own.
 */
import type { SubagentBudget } from '../types.ts';

export interface BudgetNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly budget: SubagentBudget;
}

export interface TreeCosts {
  /** Its own calls' spend. */
  readonly own: (id: string) => number;
  readonly unpriced: (id: string) => number;
}

/** Children by parent, from the members in start order. */
export function childrenOf(nodes: readonly BudgetNode[]): ReadonlyMap<string | null, readonly string[]> {
  const map = new Map<string | null, string[]>();
  for (const node of nodes) {
    const list = map.get(node.parentId) ?? [];
    list.push(node.id);
    map.set(node.parentId, list);
  }
  return map;
}

/** Its subtree's spend: its own plus all its descendants'. */
export function subtreeCost(
  id: string,
  children: ReadonlyMap<string | null, readonly string[]>,
  costs: TreeCosts,
): { readonly costUsd: number; readonly unpriced: number } {
  let costUsd = costs.own(id);
  let unpriced = costs.unpriced(id);
  for (const child of children.get(id) ?? []) {
    const below = subtreeCost(child, children, costs);
    costUsd += below.costUsd;
    unpriced += below.unpriced;
  }
  return { costUsd, unpriced };
}

/**
 * What it may still spend in US dollars: the least of its own cap minus its subtree's spend and every ancestor's
 * remaining. `Infinity` when nothing above it caps money.
 */
export function remainingUsd(
  id: string,
  byId: ReadonlyMap<string, BudgetNode>,
  children: ReadonlyMap<string | null, readonly string[]>,
  costs: TreeCosts,
): number {
  const node = byId.get(id);
  if (node === undefined) return Infinity;
  const own =
    node.budget.maxCostUsd === null ? Infinity : node.budget.maxCostUsd - subtreeCost(id, children, costs).costUsd;
  const above = node.parentId === null ? Infinity : remainingUsd(node.parentId, byId, children, costs);
  return Math.min(own, above);
}

/**
 * Model per task (A2.32, C1c.1): how hard a task is, and what a parent may ask for. Pure types; the router's
 * decisions over them are the model-tiers lane's (the coding product) and AI Manager's (AutoHUB), from one shape.
 */
import type { Tier } from './types.ts';

/**
 * How hard a task looks before it starts: `trivial` (a rename, a one-line fix), `routine` (a feature in known
 * code), `hard` (cross-module, concurrency, security, schema), `frontier` (a large plan, or `hard` failed twice).
 */
export type TaskDifficulty = 'trivial' | 'routine' | 'hard' | 'frontier';
export const TASK_DIFFICULTIES: readonly TaskDifficulty[] = ['trivial', 'routine', 'hard', 'frontier'];

/** Who judged it: a person's pick, the planner's estimate, or a rule (paths touched, failures so far). */
export type DifficultySource = 'person' | 'planner' | 'rule';

export interface DifficultyEstimate {
  readonly difficulty: TaskDifficulty;
  readonly source: DifficultySource;
  /** One line a crew card shows ("touches server/core/db: schema"). */
  readonly reason: string;
  /** The tier the router maps it to (before any escalation). */
  readonly tier: Tier;
}

/**
 * verify-check-budget's fixture, implementations and mutants (A2b.16): each check (./verify-check-budget.support.ts,
 * ./verify-check-budget.checks.ts) runs through an `Impl` (the planner, the page's read path and the spend roll-up).
 * The real `Impl` must pass every check, and each mutant must fail the check named for it, with its own failure.
 */
import { planChecks, spendByKind, type TaskSignals } from '@cuckcode/agent-runtime/checks';
import type { Kysely } from 'kysely';
import type { CheckBudgetView } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import type { LevelKeys } from './levels.ts';
import { budgetView, decideSuggestion, type ViewDeps } from './view.ts';

export interface Fixture {
  readonly services: AppServices;
  readonly userId: string;
  readonly orgId: string;
  /** Projects: `presets` (HTTP levels), `plans`, `spend`, `other` (another project's rows), `suggest`, `strict`. */
  readonly projects: Readonly<Record<'presets' | 'plans' | 'spend' | 'other' | 'suggest' | 'strict', string>>;
  /** Calls the server's own routes as the owner. */
  readonly call: (
    method: string,
    url: string,
    body?: unknown,
  ) => Promise<{ readonly status: number; readonly json: unknown }>;
}

export type ReadView = (
  db: Kysely<CoreTables>,
  keys: LevelKeys,
  now: Date,
  deps: ViewDeps,
  userId: string,
) => Promise<CheckBudgetView>;

export interface Impl {
  readonly planner: typeof planChecks;
  readonly readView: ReadView;
  readonly spend: typeof spendByKind;
}

export const REAL: Impl = {
  planner: planChecks,
  readView: (db, keys, now, deps) => budgetView(db, keys, true, now, deps),
  spend: spendByKind,
};

export const MUTANTS: readonly {
  readonly name: string;
  readonly check: CheckName;
  /** The failure the mutant must cause (so a setup error never counts as caught). */
  readonly caughtBy: RegExp;
  readonly impl: Impl;
}[] = [
  {
    // A Conservative budget wins over everything: what a push, a deploy or a proof requires is dropped.
    name: 'conservative-skips-required',
    check: 'required',
    caughtBy: /a push skipped the reviewer/,
    impl: {
      ...REAL,
      planner: (taskId, budget, signals, extra) =>
        planChecks(taskId, budget, { ...signals, riskyActions: [], proofRequires: [] }, extra),
    },
  },
  {
    name: 'planner-ignores-tripwires',
    check: 'planner',
    caughtBy: /the two tasks got the same checks/,
    impl: {
      ...REAL,
      planner: (taskId, budget, signals, extra) => planChecks(taskId, budget, { ...signals, tripwireIds: [] }, extra),
    },
  },
  {
    // Reading the page applies every suggestion it shows.
    name: 'suggestion-auto-applies',
    check: 'suggest',
    caughtBy: /research is not suggested off/,
    impl: {
      ...REAL,
      readView: async (db, keys, now, deps, userId) => {
        const view = await budgetView(db, keys, true, now, deps);
        for (const entry of view.suggestions) await decideSuggestion(db, keys, entry.kind, 'accept', userId, now, deps);
        return budgetView(db, keys, true, now, deps);
      },
    },
  },
  {
    name: 'spend-counts-other-projects',
    check: 'spend',
    caughtBy: /^supervisor .*7\.55/,
    impl: {
      ...REAL,
      spend: (rows, projectId) =>
        spendByKind(
          rows.map((row) => ({ ...row, projectId })),
          projectId,
        ),
    },
  },
];

export type CheckName = 'presets' | 'planner' | 'spend' | 'suggest' | 'required';

export function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export const tenant = <R>(f: Fixture, fn: (db: Kysely<CoreTables>) => Promise<R>): Promise<R> =>
  withTenant(f.services.db, { userId: f.userId, orgId: f.orgId }, fn);

export const keysOf = (f: Fixture, projectId: string): LevelKeys => ({
  orgId: f.orgId,
  projectId,
  sessionId: null,
  workflowId: null,
});

export const SMALL: TaskSignals = {
  files: ['src/lib/format.ts'],
  linesChanged: 4,
  tripwireIds: [],
  earlierFailures: 0,
  riskyActions: [],
  proofRequires: [],
  addsTests: false,
};

/**
 * The extra AI checks a task can get (A2b.16, DESIGN § Harness ideas, § The supervisor, § Planning mode): each is a
 * switch with its measured cost. "Extra" means each one spends model calls (or machine time) on top of the work
 * itself, so a project, a session or a workflow can trade some of them for tokens. Pure: no host code.
 *
 *  - `reviewer`       auto mode's reviewer (A2.5): one cheap call per non-read action;
 *  - `verifierDepth`  the definition-of-done checks beyond the required ones (A2b.3);
 *  - `mutation`       mutation testing in the verifier (A2b.4);
 *  - `ladderReview`   review by the next model on the ladder (A2.39);
 *  - `planCritic`     the plan critic subagent (§ Planning mode, step 5);
 *  - `research`       a researcher subagent before the work;
 *  - `supervisor`     the supervisor's model judgment (its mechanical checks are free and never switched off).
 */
import type { QualitySwitchKey } from '../quality/switches.ts';

export const CHECK_KINDS = [
  'reviewer',
  'verifierDepth',
  'mutation',
  'ladderReview',
  'planCritic',
  'research',
  'supervisor',
] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];

export const isCheckKind = (value: string): value is CheckKind => (CHECK_KINDS as readonly string[]).includes(value);

/**
 * The ledger feature key each check's model calls are filed under. A stable identifier (never the brand). The
 * supervisor's is its module's own (`supervisor`, server/features/supervisor/judgment.ts); the reviewer's calls are
 * recognised by their ledger CONTEXT (`reviewerCheck`) as well, since the runtime's model port files them under the
 * agent's feature key.
 */
export const CHECK_FEATURE_KEYS = {
  reviewer: 'reviewer',
  verifierDepth: 'verifier',
  mutation: 'mutation',
  ladderReview: 'ladder-review',
  planCritic: 'plan-critic',
  research: 'research',
  supervisor: 'supervisor',
} as const satisfies Readonly<Record<CheckKind, string>>;

/** The fields of a ledger row the kind is read from. */
export interface LedgerRowKey {
  readonly feature: string | null;
  readonly contextKind: string | null;
  readonly role: string | null;
}

/** Which check a ledger row paid for, or null when it is not a check's call (the work itself). */
export function checkKindOfRow(row: LedgerRowKey): CheckKind | null {
  if (row.contextKind === 'reviewerCheck') return 'reviewer';
  if (row.feature !== null) {
    for (const kind of CHECK_KINDS) if (CHECK_FEATURE_KEYS[kind] === row.feature) return kind;
  }
  if (row.role === 'reviewer') return 'reviewer';
  return null;
}

// ── round two's quality checks (A5.42; docs/architecture/quality-program.md) ──────────────────────────────────────

/**
 * The checks round two adds beside a definition of done's own: each is a stub until its lane replaces the body of
 * its file (./kind-<kind>.ts), and each runs only while its switch is on (../quality/switches.ts). They are a list
 * of their own, not `CHECK_KINDS`: those are the check budget's priced switches (its table, its presets, its
 * suggestions), and a quality check joins the budget only when its lane says what it costs.
 *
 *  - `review`       the fresh-context reviewer's findings on the diff (REVIEW)
 *  - `repro`        the bug's reproduction failed on the pre-fix tree and passes now (TESTS)
 *  - `duplication`  no new copy of an existing helper (HYGIENE)
 *  - `diff-size`    the change is under the diff cap, or split into stacked steps each with its proof (HYGIENE)
 */
export const QUALITY_CHECK_KINDS = ['review', 'repro', 'duplication', 'diff-size'] as const;
export type QualityCheckKind = (typeof QUALITY_CHECK_KINDS)[number];

export const isQualityCheckKind = (value: string): value is QualityCheckKind =>
  (QUALITY_CHECK_KINDS as readonly string[]).includes(value);

/** The ledger feature key a quality check's model calls are filed under (a stable identifier, never the brand). */
export const QUALITY_CHECK_FEATURE_KEYS = {
  review: 'code-review',
  repro: 'repro-first',
  duplication: 'duplication',
  'diff-size': 'diff-size',
} as const satisfies Readonly<Record<QualityCheckKind, string>>;

/** The switch each quality check runs under. */
export const QUALITY_CHECK_SWITCHES = {
  review: 'diffReviewer',
  repro: 'reproFirst',
  duplication: 'duplication',
  'diff-size': 'diffCap',
} as const satisfies Readonly<Record<QualityCheckKind, QualitySwitchKey>>;

/**
 * Where the diff reviewer's runs and findings live (./migrations/0001_code_review.sql, both dialects): written once
 * per review by the session's `ReviewSink`, read by the routes and by the reviewer's `PrecisionSource` (the project's
 * confirmed and dismissed counts), decided by the person.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely, Selectable } from 'kysely';
import { PRECISION_WINDOW, sameFinding, type PrecisionStats, type ReviewRecord } from '@cuckcode/agent-runtime/review';
import {
  CODE_REVIEW_DECIDABLE,
  type CodeReviewDecision,
  type CodeReviewFate,
  type CodeReviewFinding,
  type CodeReviewOutcome,
  type CodeReviewRun,
  type CodeReviewSeverity,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type CodeReviewTables = {
  code_review_runs: {
    id: string;
    org_id: string;
    project_id: string;
    session_id: string;
    outcome: string;
    task: string;
    model_id: string | null;
    coder_note: string | null;
    threshold: string;
    diff_chars: number;
    truncated: boolean;
    created_at: Date;
  };
  code_review_findings: {
    id: string;
    run_id: string;
    org_id: string;
    project_id: string;
    session_id: string;
    path: string;
    line: number | null;
    severity: string;
    failure: string;
    fate: string;
    reason: string | null;
    decision: string | null;
    decision_note: string | null;
    decided_by: string | null;
    decided_at: Date | null;
    created_at: Date;
  };
};

export const codeReviewDb = (db: Kysely<CoreTables>): Kysely<CoreTables & CodeReviewTables> =>
  db.$extendTables<CodeReviewTables>();

export interface ProjectKeys {
  readonly orgId: string;
  readonly projectId: string;
}

const MAX_TASK = 4_000;
const MAX_NOTE = 2_000;
/** The newest findings (any fate) a project's list shows, beside every one still waiting for a decision. */
export const MAX_LISTED = 100;
/** A bound, not a page: the open findings are listed whole up to this many (far past what a person decides). */
export const MAX_OPEN = 1_000;
/** How many decided rows are read to find the latest `PRECISION_WINDOW` distinct ones. */
const PRECISION_SCAN = PRECISION_WINDOW * 4;

/** One review and all its findings, in one transaction (the caller's). */
export async function insertReview(db: Kysely<CoreTables>, orgId: string, record: ReviewRecord): Promise<string> {
  const rdb = codeReviewDb(db);
  const runId = randomUUID();
  const at = new Date(record.at);
  await rdb
    .insertInto('code_review_runs')
    .values({
      id: runId,
      org_id: orgId,
      project_id: record.projectId,
      session_id: record.sessionId,
      outcome: record.outcome,
      task: record.task.slice(0, MAX_TASK),
      model_id: record.modelId,
      coder_note: record.coderNote?.slice(0, MAX_NOTE) ?? null,
      threshold: record.threshold,
      diff_chars: record.diffChars,
      truncated: record.truncated,
      created_at: at,
    })
    .execute();
  if (record.findings.length > 0)
    await rdb
      .insertInto('code_review_findings')
      .values(
        record.findings.map((judged) => ({
          id: randomUUID(),
          run_id: runId,
          org_id: orgId,
          project_id: record.projectId,
          session_id: record.sessionId,
          path: judged.finding.path,
          line: judged.finding.line,
          severity: judged.finding.severity,
          failure: judged.finding.failure,
          fate: judged.fate,
          reason: judged.reason,
          decision: null,
          decision_note: null,
          decided_by: null,
          decided_at: null,
          created_at: at,
        })),
      )
      .execute();
  return runId;
}

type FindingRow = Selectable<CodeReviewTables['code_review_findings']> & {
  model_id: string | null;
  coder_note: string | null;
};

const findingOf = (row: FindingRow): CodeReviewFinding => ({
  id: row.id,
  runId: row.run_id,
  sessionId: row.session_id,
  path: row.path,
  line: row.line,
  severity: row.severity as CodeReviewSeverity,
  failure: row.failure,
  fate: row.fate as CodeReviewFate,
  reason: row.reason,
  modelId: row.model_id,
  coderNote: row.fate === 'repeated' ? row.coder_note : null,
  decision: row.decision as CodeReviewDecision | null,
  decisionNote: row.decision_note,
  decidedAt: row.decided_at?.toISOString() ?? null,
  createdAt: row.created_at.toISOString(),
});

const findingsQuery = (db: Kysely<CoreTables>, keys: ProjectKeys) =>
  codeReviewDb(db)
    .selectFrom('code_review_findings as f')
    .innerJoin('code_review_runs as r', 'r.id', 'f.run_id')
    .selectAll('f')
    .select(['r.model_id', 'r.coder_note'])
    .where('f.org_id', '=', keys.orgId)
    .where('f.project_id', '=', keys.projectId);

/**
 * The project's findings, newest first: every one still waiting for the person (a decidable fate, undecided: never
 * pushed out by later reviews' refuted or capped rows), and the newest `MAX_LISTED` of any fate.
 */
export async function listFindings(db: Kysely<CoreTables>, keys: ProjectKeys): Promise<readonly CodeReviewFinding[]> {
  const [open, recent] = await Promise.all([
    findingsQuery(db, keys)
      .where('f.fate', 'in', [...CODE_REVIEW_DECIDABLE])
      .where('f.decision', 'is', null)
      .orderBy('f.created_at', 'desc')
      .orderBy('f.id')
      .limit(MAX_OPEN)
      .execute(),
    findingsQuery(db, keys).orderBy('f.created_at', 'desc').orderBy('f.id').limit(MAX_LISTED).execute(),
  ]);
  const byId = new Map<string, FindingRow>();
  for (const row of [...open, ...recent]) byId.set(row.id, row);
  return [...byId.values()]
    .sort((a, b) => b.created_at.getTime() - a.created_at.getTime() || a.id.localeCompare(b.id))
    .map(findingOf);
}

/** The project's latest review run, or null. */
export async function lastRun(db: Kysely<CoreTables>, keys: ProjectKeys): Promise<CodeReviewRun | null> {
  const rdb = codeReviewDb(db);
  const run = await rdb
    .selectFrom('code_review_runs')
    .selectAll()
    .where('org_id', '=', keys.orgId)
    .where('project_id', '=', keys.projectId)
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .limit(1)
    .executeTakeFirst();
  if (run === undefined) return null;
  const counted = await rdb
    .selectFrom('code_review_findings')
    .select((eb) => eb.fn.countAll<number | string>().as('n'))
    .where('run_id', '=', run.id)
    .executeTakeFirst();
  return {
    id: run.id,
    sessionId: run.session_id,
    outcome: run.outcome as CodeReviewOutcome,
    truncated: run.truncated,
    diffChars: run.diff_chars,
    findings: Number(counted?.n ?? 0),
    createdAt: run.created_at.toISOString(),
  };
}

export async function findingById(
  db: Kysely<CoreTables>,
  keys: ProjectKeys,
  findingId: string,
): Promise<CodeReviewFinding | null> {
  const row = await findingsQuery(db, keys).where('f.id', '=', findingId).executeTakeFirst();
  return row === undefined ? null : findingOf(row);
}

/** The person's decision on one finding (the caller checked it may be decided). */
export async function decideFinding(
  db: Kysely<CoreTables>,
  keys: ProjectKeys,
  findingId: string,
  decision: {
    readonly decision: CodeReviewDecision;
    readonly note: string | null;
    readonly by: string;
    readonly at: Date;
  },
): Promise<void> {
  await codeReviewDb(db)
    .updateTable('code_review_findings')
    .set({
      decision: decision.decision,
      decision_note: decision.note,
      decided_by: decision.by,
      decided_at: decision.at,
    })
    .where('org_id', '=', keys.orgId)
    .where('project_id', '=', keys.projectId)
    .where('id', '=', findingId)
    .execute();
}

/**
 * The project's precision counts: the person's decisions on findings the reviewer stood behind, over the latest
 * `PRECISION_WINDOW` of them. A `repeated` finding whose original return (the same session and task, the same
 * finding) was decided as well is not counted again: one defect, two rows, one decision in the count.
 */
export async function precisionStats(db: Kysely<CoreTables>, keys: ProjectKeys): Promise<PrecisionStats> {
  const rows = await codeReviewDb(db)
    .selectFrom('code_review_findings as f')
    .innerJoin('code_review_runs as r', 'r.id', 'f.run_id')
    .select(['f.session_id', 'r.task', 'f.fate', 'f.path', 'f.line', 'f.severity', 'f.failure', 'f.decision'])
    .where('f.org_id', '=', keys.orgId)
    .where('f.project_id', '=', keys.projectId)
    .where('f.fate', 'in', [...CODE_REVIEW_DECIDABLE])
    .where('f.decision', 'is not', null)
    .orderBy('f.decided_at', 'desc')
    .orderBy('f.id')
    .limit(PRECISION_SCAN)
    .execute();
  const asFinding = (row: (typeof rows)[number]) => ({ ...row, severity: row.severity as CodeReviewSeverity });
  const counted = rows
    .filter(
      (row) =>
        row.fate !== 'repeated' ||
        !rows.some(
          (other) =>
            other.fate === 'returned' &&
            other.session_id === row.session_id &&
            other.task === row.task &&
            sameFinding(asFinding(other), asFinding(row)),
        ),
    )
    .slice(0, PRECISION_WINDOW);
  const count = (decision: CodeReviewDecision): number => counted.filter((row) => row.decision === decision).length;
  return { confirmed: count('confirmed'), dismissed: count('dismissed') };
}

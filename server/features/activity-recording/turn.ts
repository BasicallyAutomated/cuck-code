/**
 * The app's own tool recording (P.15, the app half; DESIGN § Project insights, what the app will record): what a
 * session turn did, as `insight` rows for a linked hub's Insights tab, read off the turn's own steps (the runtime's
 * record) and the approvals its prompts were filed as:
 *
 *   tool-call    every tool step: the tool, ok or not, how it was allowed, how long it took
 *   test-run     a test command the agent ran (its exit code) or a background test job that ended (its counts)
 *   review-wait  every prompt filed as an approval and decided: how long it waited for the person
 *   assist-edit  every file edit the agent made, and whether it stood (the AI-assist accepted rate)
 *   deploy       a deploy job's end the agent read (the four DORA measures are counted at the hub from these)
 *
 * One row per event, ever (each event's id names its turn and call, its job or its approval), so the turn-end hook and
 * a relaunch's sweep (./sweep.ts) can both run over the same turn. Recorded only while the app is linked. A row of a
 * project linked to a hub job (`projects.linkJob`, P.5) names the job and its business; a deploy carries the change
 * times of what it shipped (./changes.ts, C4d.2).
 */
import type { AgentSession, Step, Turn } from '@cuckcode/agent-runtime';
import { sql, type Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { summarize } from '../../../packages/tool-host/src/reports/common.ts';
import { parseJunit } from '../../../packages/tool-host/src/reports/junit.ts';
import { parseTap } from '../../../packages/tool-host/src/reports/tap.ts';
import { notifyDesktop } from '../notifications/desktop.ts';
import { linkedJobIfAny } from '../app-link/ops/store.ts';
import { forwardTurnEnd, turnAttention } from './attention.ts';
import {
  commitMarks,
  deployChanges,
  hasChangeMarks,
  keepChangeMarks,
  laneMergeMarks,
  type ChangeMark,
} from './changes.ts';
import { activitySeams, enqueueActivityRow } from './outbox.ts';
import {
  insightPayload,
  type InsightBody,
  type InsightJob,
  type InsightPlace,
  type TestRunInsight,
} from './payloads.ts';

/** File edits the agent makes (the AI-assist measure). */
const EDIT_TOOLS = new Set(['write_file', 'edit_file', 'edit_notebook', 'edit_shared']);
/** The tools whose answer is a background test job. */
const TEST_JOB_TOOLS = new Set(['run_tests', 'get_test_job', 'get_test_run']);
const TEST_JOB_ENDS = new Set(['passed', 'failed', 'error']);
/** A deploy job's ends (the runner's statuses); the rest are still under way. */
const DEPLOY_ENDS = new Set(['deployed', 'succeeded', 'rolled_back', 'aborted', 'failed']);
const DEPLOY_FAILED = new Set(['rolled_back', 'aborted', 'failed']);

/**
 * A command that runs a test suite: the runner word first, after any `KEY=value` and `cd …&&`. A guess by name (the
 * agent may call its tests anything), so only the well-known runners count.
 */
const TEST_COMMAND =
  /^(?:\s*cd\s+\S+\s*&&)?\s*(?:[A-Z_][A-Z0-9_]*=\S*\s+)*(?:(?:npx|pnpm\s+exec|yarn|bunx)\s+)?(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|vitest\b|jest\b|mocha\b|pytest\b|python3?\s+-m\s+(?:pytest|unittest)\b|cargo\s+(?:test|nextest)\b|go\s+test\b|node\s+--test\b|deno\s+test\b|bun\s+test\b|make\s+(?:test|check)\b|dotnet\s+test\b|mvn\s+test\b|gradle\s+test\b|\.\/gradlew\s+test\b|rspec\b|phpunit\b)/;

export const isTestCommand = (command: string): boolean => TEST_COMMAND.test(command);

type Fields = Readonly<Record<string, unknown>>;
const fields = (value: unknown): Fields | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const whole = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

type ToolStep = Extract<Step, { kind: 'tool' }>;

/** The counts of a test report a command printed (TAP, or JUnit XML), or null when its output holds none. */
export function structuredCounts(output: string): Pick<TestRunInsight, 'total' | 'passed' | 'failed'> | null {
  // A TAP report has numbered points (`ok 1 - …`) or a plan/version line; a prose line starting "ok" is not one.
  const tap = /^\s*(?:(?:not )?ok\s+\d+\b|1\.\.\d+\s*$|TAP version \d+)/m.test(output) ? parseTap(output) : null;
  const junit = /<testsuites?[\s>]/.test(output)
    ? parseJunit(output.slice(output.search(/<(?:\?xml|testsuites?)/)))
    : null;
  const suites = tap ?? junit;
  if (suites === null || suites.length === 0) return null;
  const { total, passed, failed } = summarize(suites, 0);
  return total === 0 ? null : { total, passed, failed };
}

/**
 * A test command's run, from `run_command`'s answer; null when the step was no test run. A run is recognised from its
 * structured result first (the output holds a TAP or JUnit report: the exit code, the counts), so a project's own
 * script under any name counts; the runner-name list stays as the fallback for a runner that prints no report.
 */
function commandTestRun(
  step: ToolStep,
): (Pick<TestRunInsight, 'outcome' | 'exitCode'> & Pick<TestRunInsight, 'total' | 'passed' | 'failed'>) | null {
  if (step.call.name !== 'run_command' || !step.outcome.ok) return null;
  const command = text(fields(step.call.input)?.['command']);
  if (command === null) return null;
  const value = fields(step.outcome.value);
  if (value === null || value['processId'] !== undefined) return null; // in the background: no result yet
  const counts = activitySeams.structuredTestSignal()
    ? structuredCounts(`${text(value['stdout']) ?? ''}\n${text(value['stderr']) ?? ''}`)
    : null;
  if (counts === null && !isTestCommand(command)) return null;
  const exitCode = typeof value['exitCode'] === 'number' ? value['exitCode'] : null;
  const ended = value['termination'] === undefined || value['termination'] === 'exit';
  const none = { total: null, passed: null, failed: null };
  // 126/127: the runner could not be started; a signal or a timeout: it never finished.
  if (exitCode === null || !ended || exitCode === 126 || exitCode === 127) {
    return { outcome: 'error', exitCode, ...none };
  }
  return { outcome: exitCode === 0 ? 'passed' : 'failed', exitCode, ...(counts ?? none) };
}

/** The insights of one turn, each with its event id. */
export function turnInsights(
  session: Pick<AgentSession, 'id' | 'projectId'>,
  turn: Turn,
): readonly { readonly eventId: string; readonly body: InsightBody }[] {
  const place: InsightPlace = { projectId: session.projectId, sessionId: session.id, turnId: turn.id };
  const at = new Date(turn.endedAt ?? turn.startedAt).toISOString();
  const out: { eventId: string; body: InsightBody }[] = [];
  for (const step of turn.steps) {
    if (step.kind !== 'tool') continue;
    const key = `${turn.id}:${step.call.id}`;
    out.push({
      eventId: `tool:${key}`,
      body: {
        measure: 'tool-call',
        ...place,
        at,
        tool: step.call.name,
        ok: step.outcome.ok,
        decision: step.decision,
        durationMs: Math.max(0, Math.round(step.durationMs)),
        failure: step.outcome.ok ? null : step.outcome.reason,
      },
    });
    const ran = commandTestRun(step);
    if (ran !== null) {
      out.push({
        eventId: `test:${key}`,
        body: {
          measure: 'test-run',
          ...place,
          at,
          via: 'command',
          ...ran,
          jobId: null,
        },
      });
    }
    if (EDIT_TOOLS.has(step.call.name) && step.decision !== 'read') {
      out.push({
        eventId: `edit:${key}`,
        body: {
          measure: 'assist-edit',
          ...place,
          at,
          tool: step.call.name,
          accepted: step.outcome.ok,
          decision: step.decision,
        },
      });
    }
    if (!step.outcome.ok) continue;
    const value = fields(step.outcome.value);
    const job = fields(value?.['job']) ?? value;
    const jobId = text(job?.['id']);
    const status = text(job?.['status']);
    if (TEST_JOB_TOOLS.has(step.call.name) && jobId !== null && status !== null && TEST_JOB_ENDS.has(status)) {
      const summary = fields(job?.['summary']);
      out.push({
        eventId: `test-job:${jobId}`,
        body: {
          measure: 'test-run',
          ...place,
          at,
          via: 'test-job',
          outcome: status as TestRunInsight['outcome'],
          exitCode: null,
          jobId,
          total: whole(summary?.['total']),
          passed: whole(summary?.['passed']),
          failed: whole(summary?.['failed']),
        },
      });
    }
    if (step.call.name === 'get_deploy_job' && jobId !== null && status !== null && DEPLOY_ENDS.has(status)) {
      out.push({
        eventId: `deploy:${jobId}:${status}`,
        body: {
          measure: 'deploy',
          ...place,
          at,
          jobId,
          status,
          targetId: text(job?.['targetId']) ?? text(job?.['target']),
          release: text(job?.['version']),
          failedChange: DEPLOY_FAILED.has(status),
        },
      });
    }
  }
  return out;
}

interface DecidedApproval {
  readonly id: string;
  readonly status: string;
  readonly created_at: Date | string;
  readonly decision: unknown;
}

const asDate = (value: Date | string): Date => (value instanceof Date ? value : new Date(value));
const REVIEW_OUTCOME: Readonly<Record<string, 'approved' | 'rejected' | 'expired' | 'cancelled'>> = {
  approved: 'approved',
  running: 'approved',
  done: 'approved',
  failed: 'approved',
  rejected: 'rejected',
  expired: 'expired',
  cancelled: 'cancelled',
};

/** The session's prompts filed as approvals and decided since `since`: how long each waited (review waits). */
async function reviewWaits(
  db: Kysely<CoreTables>,
  session: Pick<AgentSession, 'id' | 'projectId'>,
  since: Date,
): Promise<readonly { readonly eventId: string; readonly body: InsightBody }[]> {
  const present = await sql<{ n: number }>`
    select count(*) as n from sqlite_master where type = 'table' and name = 'approval_requests'`.execute(db);
  if ((present.rows[0]?.n ?? 0) === 0) return [];
  const { rows } = await sql<DecidedApproval>`
    select id, status, created_at, decision from approval_requests
    where conversation_id = ${session.id} and source = 'agent' and status <> 'pending' and created_at >= ${since}
    order by created_at`.execute(db);
  const out: { eventId: string; body: InsightBody }[] = [];
  for (const row of rows) {
    const decision = fields(typeof row.decision === 'string' ? (JSON.parse(row.decision) as unknown) : row.decision);
    const decidedAt = text(decision?.['decidedAt']);
    const outcome = REVIEW_OUTCOME[row.status];
    if (outcome === undefined) continue;
    const created = asDate(row.created_at);
    const ended = decidedAt === null ? null : new Date(decidedAt);
    if (ended === null || Number.isNaN(ended.getTime())) continue; // expired or cancelled with no decision time
    out.push({
      eventId: `review:${row.id}`,
      body: {
        measure: 'review-wait',
        projectId: session.projectId,
        sessionId: session.id,
        turnId: null,
        at: ended.toISOString(),
        approvalId: row.id,
        waitedMs: Math.max(0, ended.getTime() - created.getTime()),
        outcome,
      },
    });
  }
  return out;
}

/**
 * The hub job a project is linked to (P.5), as an insight row names it, and the link whose hub it is (the row goes
 * there, accounts phase 4b); null: none (the row names no job and goes to the primary link).
 */
async function jobOf(
  db: Kysely<CoreTables>,
  projectId: string,
): Promise<{ readonly job: InsightJob; readonly linkId: string } | null> {
  if (!activitySeams.stampJob()) return null;
  const job = await linkedJobIfAny(db, projectId);
  return job === null
    ? null
    : { job: { launchSiteJobId: job.launchSiteJobId, hubBusinessId: job.businessId }, linkId: job.linkId };
}

/**
 * Keeps a turn's insight rows and its review waits for the linked hub (one transaction); answers how many were new.
 * `merges`: the lane merges of the project seen now (./changes.ts › laneMergeMarks), kept with the turn's commits.
 */
export async function recordTurnInsights(
  db: Kysely<CoreTables>,
  session: Pick<AgentSession, 'id' | 'projectId'>,
  turn: Turn,
  merges: readonly ChangeMark[] = [],
): Promise<number> {
  const events = [
    ...turnInsights(session, turn),
    ...(await reviewWaits(db, session, new Date(turn.startedAt - 1_000))),
  ];
  const commits = commitMarks(turn);
  if (events.length === 0 && commits.length === 0 && merges.length === 0) return 0;
  return db.transaction().execute(async (trx) => {
    const marks = await hasChangeMarks(trx);
    if (marks) await keepChangeMarks(trx, session.projectId, [...commits, ...merges]);
    const stamped = await jobOf(trx, session.projectId);
    const job = stamped?.job ?? null;
    let added = 0;
    for (const event of events) {
      const body: InsightBody =
        event.body.measure === 'deploy' && marks
          ? { ...event.body, changes: await deployChanges(trx, session.projectId, event.body.jobId, event.body.at) }
          : event.body;
      const payload = insightPayload(body, job);
      if (
        await enqueueActivityRow(trx, {
          ...(stamped === null ? {} : { linkId: stamped.linkId }),
          kind: 'insight',
          occurredAt: new Date(payload.at),
          payload,
          eventId: event.eventId,
        })
      )
        added += 1;
    }
    return added;
  });
}

/**
 * The sessions' turn-end edge in local mode: the turn's insights (when linked), and its end as an attention item
 * (a desktop note, and an `attention` row when linked). Never throws: recording must not break a reply.
 */
export async function turnRecorded(
  services: AppServices,
  session: Pick<AgentSession, 'id' | 'projectId' | 'title' | 'parentId'>,
  turn: Turn,
): Promise<void> {
  if (session.parentId !== null) return;
  try {
    const merges = await laneMergeMarks(services, session.projectId);
    await recordTurnInsights(services.db, session, turn, merges);
    const item = turnAttention(session, turn, services.now());
    if (item !== null) {
      await forwardTurnEnd(services.db, turn, item);
      notifyDesktop(services, { id: `turn:${turn.id}`, category: item.category, title: item.title, body: item.body });
    }
  } catch (error) {
    services.log.warn({ err: error, sessionId: session.id }, 'activity-recording: a turn could not be recorded');
  }
}

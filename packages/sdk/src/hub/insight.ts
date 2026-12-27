/**
 * The `insight` and `attention` link rows' payloads (ledger P.15, L.21): what a person's local app tells its linked
 * hub about its own work, for the hub's Insights tab (DESIGN § Project insights for Launch Site PMs) and its phone
 * pushes (C1e.11). Spend rows keep their own payload (./spend.ts, `HUB_SPEND_SCHEMA`). Self-contained like the rest of
 * ./hub (imports nothing outside it), so the hub's plugin vendors this file as it is.
 *
 *  - insight (`HUB_INSIGHT_SCHEMA`) v1: one measured event of the app's own tools: a tool call, a test run (with its outcome,
 *    so the pass rate over time is a count), a review wait (how long a card waited for the person), an AI-assisted
 *    edit (accepted or not) and a deploy's end (the DORA measures; with its change times, lead time for changes).
 *    Ids, counts, names and times only: never a file's contents, a command's output or a prompt.
 *  - attention (`HUB_ATTENTION_SCHEMA`) v1: something that waits on the person (an approval, a question) or that they should know
 *    about (a turn that failed, work that finished).
 *
 * Which Launch Site project an insight feeds rides on the row the way spend does (P.8): a project linked to a hub job
 * (`projects.linkJob`, P.5) stamps `launchSiteJobId` and `hubBusinessId`. Both are absent on a row of a project
 * with no link: it belongs to no job at the hub. Additive fields keep the version (a v1 row without them is v1).
 *
 * Versioned: `version` is bumped on any change a reader must know about, and the parsers refuse a version they do
 * not know instead of guessing. Human work is never in these rows (DESIGN: AI work is never added into human work).
 */

export const HUB_INSIGHT_SCHEMA = 'cuckcode.insight';
export const HUB_INSIGHT_VERSION = 1;
export const HUB_ATTENTION_SCHEMA = 'cuckcode.attention';
export const HUB_ATTENTION_VERSION = 1;

export const HUB_INSIGHT_MEASURES = ['tool-call', 'test-run', 'review-wait', 'assist-edit', 'deploy'] as const;
export type HubInsightMeasure = (typeof HUB_INSIGHT_MEASURES)[number];

export const HUB_TOOL_DECISIONS = ['read', 'mode', 'reviewer', 'person', 'host', 'refused'] as const;
export type HubToolDecision = (typeof HUB_TOOL_DECISIONS)[number];

/** Where an insight happened: the project, the session and the turn, when it belongs to one. */
export interface HubInsightPlace {
  readonly projectId: string | null;
  readonly sessionId: string | null;
  readonly turnId: string | null;
}

/** The hub job the project is linked to (P.5): both present, or both absent. */
export interface HubInsightJob {
  readonly launchSiteJobId?: string;
  readonly hubBusinessId?: string;
}

interface InsightHead extends HubInsightPlace, HubInsightJob {
  readonly schema: typeof HUB_INSIGHT_SCHEMA;
  readonly version: typeof HUB_INSIGHT_VERSION;
  /** When it happened (ISO, with its offset). */
  readonly at: string;
}

/** One tool call the agent made, and how it was allowed (the runtime's gate decision). */
export interface HubToolCallInsight extends InsightHead {
  readonly measure: 'tool-call';
  readonly tool: string;
  readonly ok: boolean;
  readonly decision: HubToolDecision;
  readonly durationMs: number;
  /** Why it did not succeed (`refused`, `failed`, …); null when it did. */
  readonly failure: string | null;
}

/** One test run: by a test command the agent ran, or a background test job. */
export interface HubTestRunInsight extends InsightHead {
  readonly measure: 'test-run';
  readonly via: 'command' | 'test-job';
  /** `error`: it never really ran (the runner was not found, it was killed, the job errored). */
  readonly outcome: 'passed' | 'failed' | 'error';
  readonly exitCode: number | null;
  readonly jobId: string | null;
  /** The counts, when the runner gave them; null otherwise (never a guessed zero). */
  readonly total: number | null;
  readonly passed: number | null;
  readonly failed: number | null;
}

/** How long one card (a permission prompt filed as an approval) waited for the person, and how it ended. */
export interface HubReviewWaitInsight extends InsightHead {
  readonly measure: 'review-wait';
  readonly approvalId: string;
  readonly waitedMs: number;
  readonly outcome: 'approved' | 'rejected' | 'expired' | 'cancelled';
}

/** One edit the agent made to a file, and whether it stood (accepted: it was written). */
export interface HubAssistEditInsight extends InsightHead {
  readonly measure: 'assist-edit';
  readonly tool: string;
  readonly accepted: boolean;
  readonly decision: HubToolDecision;
}

/**
 * The change times of what a deploy shipped (C4d.2, lead time for changes), from the app's own record of the
 * project: its commits since the project's previous deploy. Never guessed: a time the app did not see is null.
 */
export interface HubDeployChanges {
  /** The first commit since the previous deploy (lead time starts here); null when the app saw none. */
  readonly firstChangeAt: string | null;
  /** The last commit before this deploy, the change that went out last; null when the app saw none. */
  readonly lastChangeAt: string | null;
  /** When the work reached the deployed branch (a merge the app saw); null when it did not see one. */
  readonly mergedAt: string | null;
  /** When the deploy ended (the job's end as the agent read it). */
  readonly deployedAt: string;
  /** How many commits the app saw since the previous deploy. */
  readonly commits: number;
}

/** A deploy job's end, as the agent read it from the deploy runner (DORA: frequency, failures, restore time). */
export interface HubDeployInsight extends InsightHead {
  readonly measure: 'deploy';
  readonly jobId: string;
  readonly status: string;
  readonly targetId: string | null;
  /** The release it deployed (the job's version tag). */
  readonly release: string | null;
  /** The job failed, was aborted or rolled back (the change-failure count). */
  readonly failedChange: boolean;
  /** What it shipped, in time (absent on rows from before C4d.2). */
  readonly changes?: HubDeployChanges;
}

export type HubInsightPayload =
  HubToolCallInsight | HubTestRunInsight | HubReviewWaitInsight | HubAssistEditInsight | HubDeployInsight;

export const HUB_ATTENTION_CATEGORIES = ['approval', 'question', 'failure', 'finished', 'review', 'notice'] as const;
export type HubAttentionCategory = (typeof HUB_ATTENTION_CATEGORIES)[number];

export interface HubAttentionPayload {
  readonly schema: typeof HUB_ATTENTION_SCHEMA;
  readonly version: typeof HUB_ATTENTION_VERSION;
  readonly category: HubAttentionCategory;
  readonly title: string;
  readonly body: string;
  /** What it is about (an approval, a session), when it is about something the app can open. */
  readonly ref: { readonly kind: string; readonly id: string } | null;
  /** The in-app notification it came from, when it came from one. */
  readonly notificationId: string | null;
  readonly at: string;
}

export class HubActivityPayloadError extends Error {
  override readonly name = 'HubActivityPayloadError';
}

// ── the parsers: strict, first problem named ────────────────────────────────────────────────────────────────────

type Fields = Readonly<Record<string, unknown>>;

function fail(what: string, why: string): never {
  throw new HubActivityPayloadError(`${what} payload: ${why}`);
}

const ID = /^[A-Za-z0-9_.:-]{1,200}$/;
/** An ISO instant WITH its offset (the app writes `toISOString()`), so no reader's zone decides it. */
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

function fieldsOf(value: unknown, what: string): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(what, 'it must be an object');
  return value as Fields;
}

function idOr(value: unknown, name: string, what: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !ID.test(value)) fail(what, `${name} must be an id`);
  return value;
}

function textOf(value: unknown, name: string, what: string, max: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max)
    fail(what, `${name} must be text of at most ${String(max)} characters`);
  return value;
}

function isoOf(value: unknown, name: string, what: string): string {
  if (typeof value !== 'string' || !ISO.test(value) || Number.isNaN(Date.parse(value)))
    fail(what, `${name} must be an ISO time with its offset`);
  return value;
}

function isoOr(value: unknown, name: string, what: string): string | null {
  return value === null ? null : isoOf(value, name, what);
}

function boolOf(value: unknown, name: string, what: string): boolean {
  if (typeof value !== 'boolean') fail(what, `${name} must be true or false`);
  return value;
}

function wholeOr(value: unknown, name: string, what: string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    fail(what, `${name} must be a whole number from 0 or null`);
  return value;
}

function msOf(value: unknown, name: string, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 2_147_483_647)
    fail(what, `${name} must be milliseconds`);
  return value;
}

function oneOf<T extends string>(value: unknown, values: readonly T[], name: string, what: string): T {
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value))
    fail(what, `${name} must be one of ${values.join(', ')}`);
  return value as T;
}

function exitCodeOf(value: unknown, what: string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) fail(what, 'exitCode must be a whole number or null');
  return value;
}

function textOr(value: unknown, name: string, what: string, max: number): string | null {
  return value === null ? null : textOf(value, name, what, max);
}

function jobOf(p: Fields, what: string): HubInsightJob {
  const job = idOr(p['launchSiteJobId'], 'launchSiteJobId', what);
  const business = idOr(p['hubBusinessId'], 'hubBusinessId', what);
  if ((job === null) !== (business === null)) fail(what, 'launchSiteJobId and hubBusinessId come together');
  return job === null || business === null ? {} : { launchSiteJobId: job, hubBusinessId: business };
}

function changesOf(value: unknown, what: string): HubDeployChanges {
  const c = fieldsOf(value, `${what} changes`);
  const commits = wholeOr(c['commits'], 'changes.commits', what);
  if (commits === null) fail(what, 'changes.commits must be a whole number');
  const changes: HubDeployChanges = {
    firstChangeAt: isoOr(c['firstChangeAt'], 'changes.firstChangeAt', what),
    lastChangeAt: isoOr(c['lastChangeAt'], 'changes.lastChangeAt', what),
    mergedAt: isoOr(c['mergedAt'], 'changes.mergedAt', what),
    deployedAt: isoOf(c['deployedAt'], 'changes.deployedAt', what),
    commits,
  };
  if ((changes.firstChangeAt === null) !== (commits === 0))
    fail(what, 'changes.firstChangeAt is null exactly when no commit was seen');
  if (changes.firstChangeAt !== null && changes.firstChangeAt > changes.deployedAt)
    fail(what, 'changes.firstChangeAt is after changes.deployedAt');
  return changes;
}

/** Checks a delivered `insight` row's payload; throws `HubActivityPayloadError` naming the first problem. */
export function parseHubInsightPayload(value: unknown): HubInsightPayload {
  const what = 'insight';
  const p = fieldsOf(value, what);
  if (p['schema'] !== HUB_INSIGHT_SCHEMA) fail(what, `schema must be ${HUB_INSIGHT_SCHEMA}`);
  if (p['version'] !== HUB_INSIGHT_VERSION)
    fail(what, `version ${String(p['version'])} is not one this reader knows (${String(HUB_INSIGHT_VERSION)})`);
  const head = {
    schema: HUB_INSIGHT_SCHEMA,
    version: HUB_INSIGHT_VERSION,
    at: isoOf(p['at'], 'at', what),
    projectId: idOr(p['projectId'], 'projectId', what),
    sessionId: idOr(p['sessionId'], 'sessionId', what),
    turnId: idOr(p['turnId'], 'turnId', what),
    ...jobOf(p, what),
  } as const;
  const measure = oneOf(p['measure'], HUB_INSIGHT_MEASURES, 'measure', what);
  switch (measure) {
    case 'tool-call':
      return {
        ...head,
        measure,
        tool: textOf(p['tool'], 'tool', what, 200),
        ok: boolOf(p['ok'], 'ok', what),
        decision: oneOf(p['decision'], HUB_TOOL_DECISIONS, 'decision', what),
        durationMs: msOf(p['durationMs'], 'durationMs', what),
        failure: textOr(p['failure'], 'failure', what, 200),
      };
    case 'test-run':
      return {
        ...head,
        measure,
        via: oneOf(p['via'], ['command', 'test-job'] as const, 'via', what),
        outcome: oneOf(p['outcome'], ['passed', 'failed', 'error'] as const, 'outcome', what),
        exitCode: exitCodeOf(p['exitCode'], what),
        jobId: idOr(p['jobId'], 'jobId', what),
        total: wholeOr(p['total'], 'total', what),
        passed: wholeOr(p['passed'], 'passed', what),
        failed: wholeOr(p['failed'], 'failed', what),
      };
    case 'review-wait':
      return {
        ...head,
        measure,
        approvalId: textOf(p['approvalId'], 'approvalId', what, 200),
        waitedMs: msOf(p['waitedMs'], 'waitedMs', what),
        outcome: oneOf(p['outcome'], ['approved', 'rejected', 'expired', 'cancelled'] as const, 'outcome', what),
      };
    case 'assist-edit':
      return {
        ...head,
        measure,
        tool: textOf(p['tool'], 'tool', what, 200),
        accepted: boolOf(p['accepted'], 'accepted', what),
        decision: oneOf(p['decision'], HUB_TOOL_DECISIONS, 'decision', what),
      };
    case 'deploy':
      return {
        ...head,
        measure,
        jobId: textOf(p['jobId'], 'jobId', what, 200),
        status: textOf(p['status'], 'status', what, 40),
        targetId: textOr(p['targetId'], 'targetId', what, 200),
        release: textOr(p['release'], 'release', what, 200),
        failedChange: boolOf(p['failedChange'], 'failedChange', what),
        ...(p['changes'] === undefined ? {} : { changes: changesOf(p['changes'], what) }),
      };
  }
}

function bodyOf(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.length > 500) fail(what, 'body must be text of at most 500 characters');
  return value;
}

/** Checks a delivered `attention` row's payload; throws `HubActivityPayloadError` naming the first problem. */
export function parseHubAttentionPayload(value: unknown): HubAttentionPayload {
  const what = 'attention';
  const p = fieldsOf(value, what);
  if (p['schema'] !== HUB_ATTENTION_SCHEMA) fail(what, `schema must be ${HUB_ATTENTION_SCHEMA}`);
  if (p['version'] !== HUB_ATTENTION_VERSION)
    fail(what, `version ${String(p['version'])} is not one this reader knows (${String(HUB_ATTENTION_VERSION)})`);
  let ref: HubAttentionPayload['ref'] = null;
  if (p['ref'] !== null) {
    const r = fieldsOf(p['ref'], `${what} ref`);
    ref = { kind: textOf(r['kind'], 'ref.kind', what, 40), id: textOf(r['id'], 'ref.id', what, 200) };
  }
  return {
    schema: HUB_ATTENTION_SCHEMA,
    version: HUB_ATTENTION_VERSION,
    category: oneOf(p['category'], HUB_ATTENTION_CATEGORIES, 'category', what),
    title: textOf(p['title'], 'title', what, 200),
    body: bodyOf(p['body'], what),
    ref,
    notificationId: idOr(p['notificationId'], 'notificationId', what),
    at: isoOf(p['at'], 'at', what),
  };
}

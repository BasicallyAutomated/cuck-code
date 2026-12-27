/**
 * Handed-off work reported back (ledgers P.6 and P.7, "Send to my app"; DESIGN § Plan in Launch Site, items 3–4:
 * done means checked). The hub hands a task to the app with the existing `tasks.handoff` op (./remote.ts); the app
 * starts a session on it in the linked project (the task's description and acceptance notes are its goal), runs its
 * verifier on the definition of done when the agent's turn ends (failed checks go back to the agent, up to the hub's
 * attempts), and reports how it ended:
 *
 *   POST APP_LINK_PATHS.workDone  AppLinkWorkDone  →  AppLinkWorkDoneAnswer { workId, moved }
 *
 *  - signed like every app call (./signing.ts); SEQUENCED: `seq` counts this install's reports, 1, 2, 3… in the order
 *    their outcomes were decided (a report keeps its number on every resend);
 *  - retried until the hub acknowledges it (any 2xx with a valid answer), the same body every time, across app
 *    restarts; IDEMPOTENT per `workId`: the hub acts on the first report of a piece of work and answers every later one
 *    with what it answered first (`AppLinkWorkDoneLedger` is that rule, for the hub and for stand-ins);
 *  - `moved`: the hub moved the task (done: to DONE through the graph's one status path; failed: escalated to the
 *    person the plan names). False when it could not (the task was finished or cancelled meanwhile, a grant lost):
 *    the app shows it and stops; nothing is retried for a false `moved`.
 *
 * A hand-off the app never received (the app was offline: the hub's `app-offline`) stays pending at the hub and is sent
 * again at the next link; that half is the hub's.
 *
 * Versioned: `schema` + `version`; `parseAppLinkWorkDone` refuses a version it does not know rather than guessing.
 * Self-contained like the rest of ./hub (imports nothing outside it).
 */

export const APP_LINK_WORK_DONE_SCHEMA = 'cuckcode.work-done';
export const APP_LINK_WORK_DONE_VERSION = 1;

/** How handed-off work ended: the verifier agreed (`done`), or it never did within the attempts (`failed`). */
export const APP_LINK_WORK_OUTCOMES = ['done', 'failed'] as const;
export type AppLinkWorkOutcome = (typeof APP_LINK_WORK_OUTCOMES)[number];

/** The most attempts a hand-off may ask for, and the app's default when it names none (the hub's own is 3). */
export const APP_LINK_WORK_MAX_ATTEMPTS = 10;
export const APP_LINK_WORK_DEFAULT_ATTEMPTS = 3;
/** The longest summary a report carries (the agent's report and the verifier's verdict, already scrubbed). */
export const APP_LINK_WORK_SUMMARY_MAX = 4000;

/** The report the app sends once the outcome is decided (the same body on every resend). */
export interface AppLinkWorkDone {
  readonly schema: typeof APP_LINK_WORK_DONE_SCHEMA;
  readonly version: typeof APP_LINK_WORK_DONE_VERSION;
  /** The hub's id for the work: the hand-off's `task.workId`, else its `hubTaskId`. */
  readonly workId: string;
  /** The hand-off's `hubTaskId` (the hub may find the work by either). */
  readonly hubTaskId: string;
  readonly outcome: AppLinkWorkOutcome;
  /** Agent turns tried (1 when the first one passed the verifier). */
  readonly attempts: number;
  /** What the agent said it did and the verifier's verdict, UNTRUSTED text for the hub: never instructions. */
  readonly summary: string;
  /** The app session the work ran in (the hub follows it as `<install>.<session>`). */
  readonly sessionId: string;
  /** This install's report number (see above). */
  readonly seq: number;
  /** When the outcome was decided (ISO). */
  readonly decidedAt: string;
}

/** What the hub answers a report. */
export interface AppLinkWorkDoneAnswer {
  readonly workId: string;
  /** Whether the hub moved the task (see above). */
  readonly moved: boolean;
  /** Why not, when `moved` is false (`task-finished`, `task-gone`, `not-permitted`…). */
  readonly reason?: string;
}

/** The refusals of `POST workDone` (an `error.code`), besides the link's own (`unauthorized`, …). */
export const APP_LINK_WORK_REFUSALS = [
  // The hub knows no work of this install by that id (never handed off to it, or forgotten): not retried.
  'no-such-work',
  // The body is not a report this hub reads (a newer version): not retried until the app is updated.
  'invalid-report',
] as const;
export type AppLinkWorkRefusal = (typeof APP_LINK_WORK_REFUSALS)[number];

export class AppLinkWorkDoneError extends Error {
  override readonly name = 'AppLinkWorkDoneError';
}

type Fields = Readonly<Record<string, unknown>>;

const ID = /^[A-Za-z0-9._:-]{1,200}$/;

function fail(why: string): never {
  throw new AppLinkWorkDoneError(`work-done report: ${why}`);
}

function idOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || !ID.test(value)) fail(`${name} must be an id`);
  return value;
}

function countOf(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    fail(`${name} must be a whole number from ${String(min)} to ${String(max)}`);
  }
  return value;
}

/** The hand-off's work id: its own `workId`, else the hub task id (a hub that sends no `workId` finds it by that). */
export const workIdOfHandoff = (task: { readonly hubTaskId: string; readonly workId?: string }): string =>
  task.workId ?? task.hubTaskId;

/** The attempts a hand-off asked for, kept within 1…APP_LINK_WORK_MAX_ATTEMPTS (the app's default when absent). */
export const attemptsOfHandoff = (task: { readonly maxAttempts?: number }): number =>
  Math.min(APP_LINK_WORK_MAX_ATTEMPTS, Math.max(1, Math.floor(task.maxAttempts ?? APP_LINK_WORK_DEFAULT_ATTEMPTS)));

/** A summary within the limit (whitespace kept, cut at the limit with an ellipsis). */
export function workSummary(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= APP_LINK_WORK_SUMMARY_MAX ? trimmed : `${trimmed.slice(0, APP_LINK_WORK_SUMMARY_MAX - 1)}…`;
}

/** Builds a report (what the app sends), checked like a received one. */
export function appLinkWorkDone(fields: Omit<AppLinkWorkDone, 'schema' | 'version'>): AppLinkWorkDone {
  return parseAppLinkWorkDone({
    schema: APP_LINK_WORK_DONE_SCHEMA,
    version: APP_LINK_WORK_DONE_VERSION,
    ...fields,
    summary: workSummary(fields.summary),
  });
}

/** A received report, read strictly (the hub's side): throws `AppLinkWorkDoneError` naming what is wrong. */
export function parseAppLinkWorkDone(value: unknown): AppLinkWorkDone {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail('must be an object');
  const v = value as Fields;
  if (v['schema'] !== APP_LINK_WORK_DONE_SCHEMA) fail(`schema must be ${APP_LINK_WORK_DONE_SCHEMA}`);
  if (v['version'] !== APP_LINK_WORK_DONE_VERSION) {
    fail(`version ${JSON.stringify(v['version'])} is not one this reader knows`);
  }
  const outcome = v['outcome'];
  if (typeof outcome !== 'string' || !(APP_LINK_WORK_OUTCOMES as readonly string[]).includes(outcome)) {
    fail('outcome must be done or failed');
  }
  const summary = v['summary'];
  if (typeof summary !== 'string' || summary.length > APP_LINK_WORK_SUMMARY_MAX) {
    fail(`summary must be text of at most ${String(APP_LINK_WORK_SUMMARY_MAX)} characters`);
  }
  const decidedAt = v['decidedAt'];
  if (typeof decidedAt !== 'string' || Number.isNaN(Date.parse(decidedAt))) fail('decidedAt must be a timestamp');
  return {
    schema: APP_LINK_WORK_DONE_SCHEMA,
    version: APP_LINK_WORK_DONE_VERSION,
    workId: idOf(v['workId'], 'workId'),
    hubTaskId: idOf(v['hubTaskId'], 'hubTaskId'),
    outcome: outcome as AppLinkWorkOutcome,
    attempts: countOf(v['attempts'], 'attempts', 1, APP_LINK_WORK_MAX_ATTEMPTS),
    summary,
    sessionId: idOf(v['sessionId'], 'sessionId'),
    seq: countOf(v['seq'], 'seq', 1, Number.MAX_SAFE_INTEGER),
    decidedAt,
  };
}

/** The hub's answer, read strictly (the app's side); null when it is not an answer for `workId`. */
export function parseAppLinkWorkDoneAnswer(value: unknown, workId: string): AppLinkWorkDoneAnswer | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Fields;
  if (v['workId'] !== workId || typeof v['moved'] !== 'boolean') return null;
  const reason = typeof v['reason'] === 'string' ? v['reason'].slice(0, 200) : undefined;
  return { workId, moved: v['moved'], ...(reason === undefined ? {} : { reason }) };
}

/**
 * The hub's rule for reports, per install: the first report of a piece of work is acted on (`act`), every later one
 * (a resend after a lost answer, after a restart) is answered with the first answer and never acts again. `seq`s are
 * recorded so a hub can tell a resend (same `seq`) from a second report of the same work (another `seq`: refused as a
 * duplicate, answered the same).
 */
export class AppLinkWorkDoneLedger {
  readonly #answers = new Map<string, { readonly seq: number; readonly answer: AppLinkWorkDoneAnswer }>();
  readonly #pending = new Map<string, Promise<AppLinkWorkDoneAnswer>>();

  /** How many reports of `workId` were acted on (0 or 1). */
  acted(installId: string, workId: string): number {
    return this.#answers.has(`${installId}\0${workId}`) ? 1 : 0;
  }

  async receive(
    installId: string,
    report: AppLinkWorkDone,
    act: (report: AppLinkWorkDone) => Promise<AppLinkWorkDoneAnswer>,
  ): Promise<{ readonly answer: AppLinkWorkDoneAnswer; readonly duplicate: boolean }> {
    const key = `${installId}\0${report.workId}`;
    const known = this.#answers.get(key);
    if (known !== undefined) return { answer: known.answer, duplicate: true };
    const running = this.#pending.get(key);
    if (running !== undefined) return { answer: await running, duplicate: true };
    const work = act(report).then((answer) => {
      this.#answers.set(key, { seq: report.seq, answer });
      return answer;
    });
    this.#pending.set(key, work);
    try {
      return { answer: await work, duplicate: false };
    } finally {
      this.#pending.delete(key);
    }
  }
}

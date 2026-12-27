/**
 * Handed-off work, done means checked (ledgers P.6 and P.7, the app's half of "Send to my app"; the wire:
 * ../../../packages/sdk/src/hub/app-link/work.ts). Every hub task handed off here (`tasks.handoff`, ./ops/sessions.ts)
 * becomes one piece of work, driven to an acknowledged report:
 *
 *   working    the agent's turn in the hand-off session runs (its goal: the task, its description and acceptance notes)
 *   verifying  the turn ended: the verifier (./work-verifier.ts, a separate read-only checker session) runs the
 *              definition of done. PASS → the outcome is `done`. FAIL → the verifier's words go back to the agent as its
 *              next turn (`working` again, one more attempt), until the hand-off's attempts are spent → `failed`
 *   reporting  the outcome is decided and the report's body fixed (its `seq` the install's next, its summary scrubbed of
 *              secret values): `POST /app/work/done`, signed with the link's key, retried with backoff until the hub
 *              acknowledges it (across relaunches, the same body every time; the hub keeps one per work id)
 *   reported   the hub answered `{workId, moved}`: kept for the Hub connection line, nothing more is sent
 *
 * The outcome is never reported before the verifier has decided it (the proof's mutant `verifyFirst` reports right after
 * the turn). Every state is in the database (./work-store.ts), so a relaunch picks each piece of work up where it was:
 * a turn still running is waited on, a report not yet acknowledged is sent again. Sessions are reached only through the
 * Code API as the local person (./work-turns.ts, ./ops/sessions.ts), never their internals.
 */
import {
  AppLinkError,
  appLinkWorkDone,
  attemptsOfHandoff,
  workIdOfHandoff,
  type AppLinkHandoffResult,
  type AppLinkHandoffTask,
  type AppLinkWorkOutcome,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import { backoffMs } from '../../core/link/connector.ts';
import type { AppServices } from '../../core/module.ts';
import { relayFor, type EventRelay } from './events.ts';
import { hubClientOf } from './hub-reads.ts';
import { steer } from './ops/sessions.ts';
import { withoutSecrets } from './remote.ts';
import { endedTurn, waitForTurn, type TurnWait } from './work-turns.ts';
import { checkerVerifier, type WorkVerifier } from './work-verifier.ts';
import {
  decide,
  keepWork,
  markReported,
  markRetried,
  markVerifying,
  openWork,
  refOfWork,
  reportFailed,
  workOf,
  type StoredWork,
  type WorkRef,
} from './work-store.ts';

/** The rules of the driver as one replaceable table (like ./seams.ts): a proof weakens ONE and shows it is caught. */
export interface WorkSeams {
  /** Whether the outcome waits for the verifier (always; false reports `done` right after the turn: the mutant). */
  verifyFirst(): boolean;
  /** The verifier (the checker session; a test may plant its own). */
  verifier(services: AppServices, relay: EventRelay): WorkVerifier;
  /** How a turn is waited on. */
  turnWait(): TurnWait;
  /** How long a report waits before it is sent again after `failures` failures in a row. */
  reportDelayMs(failures: number): number;
}

const WORK_TURN_TIMEOUT_MS = 12 * 60 * 60 * 1000;
const REPORT_CAP_MS = 60_000;

function realWorkSeams(): WorkSeams {
  return {
    verifyFirst: () => true,
    verifier: (services, relay) => checkerVerifier(services, relay, () => workSeams.turnWait()),
    turnWait: () => ({ pollMs: (tries) => Math.min(5_000, 500 + tries * 250), timeoutMs: WORK_TURN_TIMEOUT_MS }),
    reportDelayMs: (failures) => Math.min(backoffMs(failures), REPORT_CAP_MS),
  };
}

export const workSeams: WorkSeams = realWorkSeams();

export function resetWorkSeams(): void {
  Object.assign(workSeams, realWorkSeams());
}

/** The goal the hand-off's session works towards and the verifier checks (acceptance notes, else the description). */
export const goalOfHandoff = (task: AppLinkHandoffTask): string =>
  (task.acceptance ?? task.description ?? '').trim().slice(0, 50_000);

/** The agent's next turn after the verifier sent the work back. */
export function retryPrompt(work: StoredWork, why: string): string {
  return [
    `The verifier checked your work on "${work.title}" and does not agree yet: ${why}`,
    '',
    `Keep working until the definition of done is met, then say what you did (attempt ${String(work.attempts + 1)} of ${String(work.maxAttempts)}).`,
  ].join('\n');
}

const SUMMARY_REPORT_MAX = 2500;

function summaryOf(agentReport: string, verdict: string): string {
  const report = agentReport.trim();
  const cut = report.length > SUMMARY_REPORT_MAX ? `${report.slice(0, SUMMARY_REPORT_MAX - 1)}…` : report;
  return `${cut === '' ? '(the agent said nothing)' : cut}\n\n${verdict}`;
}

/** What may go up: the summary with every secret value the app holds replaced by its marker. */
async function scrubbed(services: AppServices, projectId: string, text: string): Promise<string> {
  const out = await withoutSecrets(services, { summary: text }, [projectId]);
  const summary = (out as { summary?: unknown } | null)?.summary;
  return typeof summary === 'string' ? summary : '';
}

/**
 * Drives every link's handed-off work (accounts phase 4b: a piece of work is its link's and that hub's work id; its
 * turns are steered through its link's relay and its report goes to its link's hub, never another's).
 */
class WorkDriver {
  readonly #services: AppServices;
  readonly #running = new Map<string, Promise<void>>();
  #abort = new AbortController();

  constructor(services: AppServices) {
    this.#services = services;
  }

  /** The relay of the work's link (its retries are that hub's turns). */
  #relay(work: WorkRef): EventRelay {
    return relayFor(this.#services, work.linkId);
  }

  /** Drives one piece of work (once at a time per link and work id). */
  drive(ref: WorkRef): Promise<void> {
    const key = `${ref.linkId}\n${ref.workId}`;
    const running = this.#running.get(key);
    if (running !== undefined) return running;
    const signal = this.#abort.signal;
    const work = this.#loop(ref, signal)
      .catch((error: unknown) => {
        if (!signal.aborted)
          this.#services.log.warn({ err: error, workId: ref.workId }, 'app-link: handed-off work stopped');
      })
      .finally(() => this.#running.delete(key));
    this.#running.set(key, work);
    return work;
  }

  /** Picks up every piece of work a relaunch (or an earlier failure) left unacknowledged, every link's. */
  async resume(): Promise<void> {
    if (this.#abort.signal.aborted) this.#abort = new AbortController();
    for (const work of await openWork(this.#services.db)) void this.drive(refOfWork(work));
  }

  /** Stops driving (the app closes); what was reached is kept and resumed at the next launch. */
  async stop(): Promise<void> {
    this.#abort.abort();
    await Promise.allSettled([...this.#running.values()]);
  }

  async #loop(ref: WorkRef, signal: AbortSignal): Promise<void> {
    const { db } = this.#services;
    const now = () => this.#services.now();
    const { workId } = ref;
    for (;;) {
      if (signal.aborted) return;
      const work = await workOf(db, workId, ref.linkId);
      if (work === null || work.state === 'reported') return;
      if (work.state === 'working') {
        const ended = await waitForTurn(this.#services, work.sessionId, work.turnId, workSeams.turnWait(), signal);
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the abort lands during the await; TypeScript keeps the loop's narrowing
        if (signal.aborted) return;
        if (ended === null) this.#services.log.info({ workId }, 'app-link: a handed-off turn did not end in time');
        await markVerifying(db, ref, now());
        continue;
      }
      if (work.state === 'verifying') {
        await this.#verify(work, signal);
        continue;
      }
      if (await this.#report(work)) continue;
      await this.#sleepUntil(work, signal);
    }
  }

  async #verify(work: StoredWork, signal: AbortSignal): Promise<void> {
    const { db } = this.#services;
    const now = () => this.#services.now();
    const agentReport = (await endedTurn(this.#services, work.sessionId, work.turnId))?.text ?? '';
    if (!workSeams.verifyFirst()) {
      await this.#decide(work, 'done', summaryOf(agentReport, 'Not checked.'));
      return;
    }
    const verdict = await workSeams
      .verifier(this.#services, this.#relay(refOfWork(work)))
      .verify(work, agentReport, signal);
    if (signal.aborted) return;
    const words = `Verifier: ${verdict.pass ? 'PASS' : 'FAIL'} — ${verdict.why}`;
    if (verdict.pass) {
      await this.#decide(work, 'done', summaryOf(agentReport, words));
      return;
    }
    if (work.attempts >= work.maxAttempts) {
      await this.#decide(work, 'failed', summaryOf(agentReport, `${words} (after ${String(work.attempts)} attempts)`));
      return;
    }
    const next = await steer(this.#services, this.#relay(refOfWork(work)), {
      sessionId: work.sessionId,
      content: retryPrompt(work, verdict.why),
    });
    await markRetried(db, refOfWork(work), next.messageId ?? work.turnId, now());
  }

  async #decide(work: StoredWork, outcome: AppLinkWorkOutcome, summary: string): Promise<void> {
    const text = await scrubbed(this.#services, work.projectId, summary);
    await decide(this.#services.db, refOfWork(work), outcome, text, this.#services.now());
  }

  /** Sends the report once; true when the hub acknowledged it. */
  async #report(work: StoredWork): Promise<boolean> {
    const { db } = this.#services;
    const now = () => this.#services.now();
    if (work.nextReportAt !== null && Date.parse(work.nextReportAt) > now().getTime()) return false;
    if (work.outcome === null || work.seq === null || work.decidedAt === null) return false;
    const fail = async (why: string) => {
      const next = new Date(now().getTime() + workSeams.reportDelayMs(work.reportTries + 1));
      await reportFailed(db, refOfWork(work), why, next, now());
      return false;
    };
    // The hub that handed it off, and only it (an unlinked one: not-linked, tried again later).
    const client = await hubClientOf(this.#services, undefined, undefined, refOfWork(work).linkId);
    if (client === null) return fail('not-linked');
    try {
      const answer = await client.reportWorkDone(
        appLinkWorkDone({
          workId: work.workId,
          hubTaskId: work.hubTaskId,
          outcome: work.outcome,
          attempts: work.attempts,
          summary: work.summary ?? '',
          sessionId: work.sessionId,
          seq: work.seq,
          decidedAt: work.decidedAt,
        }),
      );
      await markReported(db, refOfWork(work), answer, now());
      return true;
    } catch (error) {
      return fail(error instanceof AppLinkError ? error.code : 'unreachable');
    }
  }

  async #sleepUntil(work: StoredWork, signal: AbortSignal): Promise<void> {
    const fresh = await workOf(this.#services.db, work.workId, refOfWork(work).linkId);
    const at = fresh?.nextReportAt === null || fresh === null ? 0 : Date.parse(fresh.nextReportAt);
    const ms = Math.max(10, Math.min(at - this.#services.now().getTime(), REPORT_CAP_MS));
    await new Promise<void>((done) => {
      const timer = setTimeout(done, ms);
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          done();
        },
        { once: true },
      );
    });
  }
}

const DRIVERS = new WeakMap<AppServices, WorkDriver>();

/** This app's driver of handed-off work (every link's). */
export function workDriverFor(services: AppServices): WorkDriver {
  let driver = DRIVERS.get(services);
  if (driver === undefined) {
    driver = new WorkDriver(services);
    DRIVERS.set(services, driver);
  }
  return driver;
}

/**
 * A hub task was just handed off (./ops/index.ts): the piece of work it is is kept (once per work id; asking again
 * keeps the first) and driven. Answers at once; the work runs in the background.
 */
export async function trackHandedOffWork(
  services: AppServices,
  relay: EventRelay,
  task: AppLinkHandoffTask,
  handed: AppLinkHandoffResult,
): Promise<void> {
  if (handed.messageId === null || handed.messageId === '') return;
  const kept = await keepWork(
    services.db,
    {
      // The link the hand-off came on (its relay's): the work and its report are that hub's.
      linkId: relay.linkId,
      workId: workIdOfHandoff(task),
      hubTaskId: task.hubTaskId,
      projectId: handed.projectId,
      sessionId: handed.sessionId,
      title: task.title,
      goal: goalOfHandoff(task),
      turnId: handed.messageId,
      maxAttempts: attemptsOfHandoff(task),
    },
    services.now(),
  );
  void workDriverFor(services).drive(refOfWork(kept));
}

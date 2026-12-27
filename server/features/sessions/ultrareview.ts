/**
 * Claude Code's Ultrareview on a session that runs on Claude Code here (2026-11-28: a Claude Code session in this
 * app has, Ultrareview included).
 *
 *   claude ultrareview [<PR number> | <base>] --json --trust-workspace --no-post --timeout <minutes>
 *
 * run in the project's folder, signed in exactly as the session's turns are (../engines/sign-in.ts `engineEnv`: the
 * project's Claude account's own config folder and home, nothing of the host's credentials), and confined the same way
 * (a local session's turn runs unconfined; the seam takes the turn engine's confinement when one is given). It blocks
 * for the 5 to 15 minutes the cloud review takes and prints the review's `bugs.json` on stdout (./ultrareview-findings.ts
 * reads it); its progress goes to stderr. So it runs as BACKGROUND work of this process, never inside a request: the
 * start answers at once with the review's row, the row is the state (`code_ultrareviews`), and the page reads it again.
 *
 * Not on the job queue on purpose: a job is retried, and every launch of `claude ultrareview` is a new review that uses
 * a free run or bills the account's usage credits. One runs at a time per session (this process's registry decides;
 * the row is what is shown). The person's Start is their consent to the run (the subcommand asks for none itself);
 * `--trust-workspace` trusts the project's folder for that run only, `--no-post` never posts to a pull request.
 *
 * Refused: a session not on Claude Code HERE (the agent, a peer's engine, tools on an SSH machine, a client-hosted
 * session), a chat with no project, a closed session, while a turn runs, while a review runs, a target that is neither
 * a PR number nor a strict ref (passed as one argument, never through a shell), an account that is an API key
 * (Ultrareview needs a claude.ai subscription), a Claude Code older than 2.1.309, and a project that blocks Claude Code.
 *
 * It ends: done (exit 0), failed (its exit code and stderr tail, said plainly), timed out (the CLI's own `--timeout`,
 * then this server's watchdog a little later), stopped when its session is deleted (the project's release, or a check
 * every half minute that its row is still there), and failed at the next start
 * for a row still running (its findings were lost: the cloud review may have finished, and counts as a run).
 */
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AgentSession } from '@cuckcode/agent-runtime';
import {
  CODE_ULTRAREVIEW_PR_PATTERN,
  CODE_ULTRAREVIEW_REF_PATTERN,
  type CodeUltrareview,
  type CodeUltrareviewState,
  type GetCodeUltrareviewResult,
  type StartCodeUltrareviewRequest,
} from '../../../src/api/contract/index.ts';
import type { Kysely } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { conflict, validation } from '../../core/errors.ts';
import type { ProjectRelease } from '../../core/events.ts';
import type { AppServices } from '../../core/module.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { actorOf, sealingKey } from '../accounts/context.ts';
import { openForCode } from '../code/workspace.ts';
import { accountSignIns, engineAccountFor, enginesRoot } from '../engines/accounts.ts';
import { ENGINE_RUN_MARKER } from '../engines/claude-code.ts';
import { claudeCodeInstall } from '../engines/claude-install.ts';
import type { EngineConfinement } from '../engines/confined.ts';
import { redactorFor, stopChild } from '../engines/process.ts';
import { EngineRefused, engineEnv, type EngineSignIn } from '../engines/sign-in.ts';
import { claudeCodeGate } from '../governance/gates.ts';
import { liveTurnsOf } from './live.ts';
import { isChatsContainer } from './projectless-runtime.ts';
import { sessionEngineOf } from './runs-on.ts';
import { asOwner, type SessionOwner } from './store.ts';
import { readFindings } from './ultrareview-findings.ts';

/** The CLI's own `--timeout` (its default too): the review is given up after this long. */
export const ULTRAREVIEW_TIMEOUT_MINUTES = 45;
/** The oldest Claude Code whose `ultrareview` takes `--trust-workspace` (and `--no-post`). */
export const ULTRAREVIEW_MIN_VERSION = '2.1.309';
const STDOUT_CAP = 1_000_000;
const STDERR_TAIL = 4_000;
const RAW_CAP = 64_000;
const ERROR_CAP = 2_000;

export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
const defaultSpawn: SpawnFn = (command, args, options) => nodeSpawn(command, [...args], options);

/** What a proof swaps in (never set by the app): how the CLI starts, the host environment, the clocks. */
export interface UltrareviewSeams {
  readonly spawn?: SpawnFn;
  readonly hostEnv?: NodeJS.ProcessEnv;
  readonly confine?: EngineConfinement;
  readonly timeoutMinutes?: number;
  /** How long after the CLI's own timeout this server stops it (default a minute). */
  readonly graceMs?: number;
  /** How often a running review checks that its session (its row) is still there (default 30 s). */
  readonly watchMs?: number;
}

const seams = new WeakMap<AppServices, UltrareviewSeams>();

export function setUltrareviewSeams(services: AppServices, value: UltrareviewSeams | null): void {
  if (value === null) seams.delete(services);
  else seams.set(services, value);
}

interface Running {
  readonly id: string;
  readonly projectId: string;
  /** Stops it; the row says `reason`. */
  stop(reason: string): void;
  /** Settles once its row is written. */
  readonly done: Promise<void>;
}

/** The reviews running in this process, by session: `starting` holds the place while one launches. */
const registries = new WeakMap<AppServices, Map<string, Running | 'starting'>>();

function registryOf(services: AppServices): Map<string, Running | 'starting'> {
  let registry = registries.get(services);
  if (registry === undefined) {
    registry = new Map();
    registries.set(services, registry);
  }
  return registry;
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type UltrareviewTables = {
  code_ultrareviews: {
    id: string;
    session_id: string;
    target: string | null;
    state: CodeUltrareviewState;
    started_at: Date;
    ended_at: Date | null;
    exit_code: number | null;
    error: string | null;
    stderr_tail: string | null;
    findings: string | null;
  };
};
type Row = UltrareviewTables['code_ultrareviews'];

/** The reviews' table, on any handle (a tenant transaction or the system one). */
const rowsOf = <DB>(db: Kysely<DB>) => db.$extendTables<UltrareviewTables>();

/**
 * The target as the CLI takes it: null (the default branch), a PR number or a strict ref. Anything else is refused
 * here as well as by the route's schema: the value becomes one argument of the CLI and must never look like a flag.
 */
export function ultrareviewTarget(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const target = raw.trim();
  if (target === '') return null;
  if (CODE_ULTRAREVIEW_PR_PATTERN.test(target) || CODE_ULTRAREVIEW_REF_PATTERN.test(target)) return target;
  throw validation('A target is a pull request number or a base branch, tag or commit (letters, digits and ._/-).');
}

/** The CLI's arguments, one per element (spawned without a shell): the target before `--trust-workspace`. */
export const ultrareviewArgs = (target: string | null, minutes: number): readonly string[] => [
  'ultrareview',
  ...(target === null ? [] : [target]),
  '--json',
  '--trust-workspace',
  '--no-post',
  '--timeout',
  String(minutes),
];

/** Whether Claude Code `version` (`2.1.330`) is at least `min`. An unreadable version is taken as new enough. */
export function versionAtLeast(version: string | null, min: string): boolean {
  if (version === null) return true;
  const parts = (text: string): number[] => (/^\d+\.\d+\.\d+/.exec(text)?.[0] ?? '').split('.').map(Number);
  const have = parts(version);
  const need = parts(min);
  if (have.length !== 3 || have.some((part) => !Number.isFinite(part))) return true;
  for (let at = 0; at < 3; at += 1) {
    const a = have[at] ?? 0;
    const b = need[at] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

/** Why a review failed, said plainly from its exit code and what it printed on stderr. */
export function failureText(code: number | null, stderr: string): string {
  const said = stderr.trim();
  const last =
    said
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .at(-1)
      ?.slice(0, 300) ?? '';
  if (code === 130) return 'The review was interrupted before its findings arrived.';
  if (/workspace not trusted/i.test(said))
    return 'Claude Code did not trust the project’s folder, so the review did not run.';
  if (/unknown (command|option)|unrecognized (command|option)|did you mean/i.test(said))
    return `This Claude Code does not take \`ultrareview\` with these options: update Claude Code to ${ULTRAREVIEW_MIN_VERSION} or later.`;
  if (/usage credits|extra usage|enable (usage|billing)/i.test(said))
    return 'The account’s free Ultrareview runs are used up and its usage credits are off: turn usage credits on for that Claude account, then start it again.';
  // Tight patterns: its progress lines name claude.ai (the review's own link) on any run.
  if (
    /not logged in|run \/login|please (log ?in|sign in)|requires? (a )?claude\.ai|authentication (failed|required)|invalid api key|unauthori[sz]ed|\b401\b/i.test(
      said,
    )
  )
    return 'Ultrareview needs the Claude account signed in with claude.ai: sign it in under Settings › Claude Code accounts, then start it again.';
  if (/too large/i.test(said)) return `The change is too large for Ultrareview: ${last}`;
  if (/nothing to review|no changes|empty diff/i.test(said)) return `There is nothing to review: ${last}`;
  if (/timed out/i.test(said)) return 'The review did not finish in time.';
  return `Ultrareview stopped (exit ${code === null ? 'unknown' : String(code)})${last === '' ? '.' : `: ${last}`}`;
}

/** The page's view of a row: its findings read from what it printed (or the printed text, when they cannot be read). */
export function reviewView(row: Row): CodeUltrareview {
  const read = row.state === 'done' && row.findings !== null ? readFindings(row.findings) : null;
  return {
    id: row.id,
    sessionId: row.session_id,
    target: row.target,
    state: row.state,
    startedAt: row.started_at.toISOString(),
    endedAt: row.ended_at === null ? null : row.ended_at.toISOString(),
    findings: read?.findings ?? null,
    findingsTotal: read?.total ?? 0,
    raw: row.state === 'done' && read === null ? (row.findings ?? '').slice(0, RAW_CAP) : null,
    error: row.state === 'failed' ? (row.error ?? 'The review failed.') : null,
    exitCode: row.exit_code,
    stderrTail: row.state === 'failed' ? row.stderr_tail : null,
  };
}

/** The session's latest review (`GET …/ultrareview`). */
export async function latestUltrareview(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<GetCodeUltrareviewResult> {
  const row = await asOwner(services, owner, (db) =>
    rowsOf(db)
      .selectFrom('code_ultrareviews')
      .selectAll()
      .where('session_id', '=', sessionId)
      .orderBy('started_at', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirst(),
  );
  return { sessionId, review: row === undefined ? null : reviewView(row) };
}

const accountsEnvOf = (services: AppServices) => ({ db: services.db, key: sealingKey(services), now: services.now });

/** The session's sign-in, as its turns are signed in: its project's Claude account, a subscription (claude.ai) only. */
async function signInFor(services: AppServices, principal: Principal, projectId: string): Promise<EngineSignIn> {
  const env = accountsEnvOf(services);
  const actor = actorOf(principal);
  try {
    const account = await engineAccountFor(env, actor, 'claude-code', projectId);
    const signIn = await accountSignIns(env, actor, enginesRoot(services)).signIn(account.accountId, 'claude-code');
    if (signIn.kind !== 'claude-config')
      throw validation(
        'Ultrareview needs a Claude subscription account (claude.ai): this project’s Claude account is an Anthropic API key, which cannot start one.',
      );
    return signIn;
  } catch (error) {
    if (error instanceof EngineRefused)
      throw validation(
        'This session’s Claude account cannot run Claude Code now: pick it again in Settings › Claude Code accounts.',
      );
    throw error;
  }
}

/**
 * Starts a review of `session` (its route checked it is the caller's). Answers the running row at once; the CLI goes
 * on in the background.
 */
export async function startUltrareview(
  services: AppServices,
  principal: Principal,
  session: AgentSession,
  request: StartCodeUltrareviewRequest,
): Promise<CodeUltrareview> {
  const target = ultrareviewTarget(request.target);
  const owner: SessionOwner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  if (session.status === 'closed') throw validation('This session is closed.');
  if (session.parentId !== null) throw validation('A subagent’s session has no Ultrareview: start it from its parent.');
  if (!modulesRun(services, ['accounts', 'engines'])) throw validation('Claude Code does not run in this app.');
  if (await isChatsContainer(services, session.projectId))
    throw validation('A chat with no project has no repository to review: move it into a project first.');
  const engine = await sessionEngineOf(services, owner, session.id);
  if (engine.kind !== 'claude-code')
    throw validation(
      'Ultrareview runs on a session that runs on Claude Code on this computer: choose Claude Code in the Harness menu first.',
    );
  if (liveTurnsOf(services).running(session.id) !== null)
    throw conflict('This session is answering: start the review when the reply has finished.');
  const registry = registryOf(services);
  if (registry.has(session.id)) throw conflict('An Ultrareview is already running for this session.');
  // The place is held from here (no await between the check and this), so two starts never launch two reviews.
  registry.set(session.id, 'starting');
  try {
    return await launch(services, principal, owner, session, target);
  } catch (error) {
    if (registry.get(session.id) === 'starting') registry.delete(session.id);
    throw error;
  }
}

async function launch(
  services: AppServices,
  principal: Principal,
  owner: SessionOwner,
  session: AgentSession,
  target: string | null,
): Promise<CodeUltrareview> {
  const seam = seams.get(services) ?? {};
  const install = await claudeCodeInstall(services);
  if (!install.installed)
    throw validation('Claude Code isn’t installed on this computer, so Ultrareview cannot run here.');
  if (!versionAtLeast(install.version, ULTRAREVIEW_MIN_VERSION))
    throw validation(
      `Ultrareview from this app needs Claude Code ${ULTRAREVIEW_MIN_VERSION} or later (this computer has ${install.version ?? 'an older one'}): update Claude Code.`,
    );
  const project = await withTenant(services.db, owner, (db) =>
    openForCode(db, services, principal, session.projectId, 'work'),
  );
  const signIn = await signInFor(services, principal, session.projectId);
  // A project (or organisation) that blocks Claude Code never sends it the repository (Ultrareview uploads it).
  const actor = actorOf(principal);
  const governed = await claudeCodeGate(
    services.db,
    actor,
    { projectId: session.projectId, sessionId: session.id, modelId: 'ultrareview' },
    services.now,
  );
  const minutes = seam.timeoutMinutes ?? ULTRAREVIEW_TIMEOUT_MINUTES;
  const args = ultrareviewArgs(target, minutes);
  const env = engineEnv(seam.hostEnv ?? process.env, signIn, { DISABLE_AUTOUPDATER: '1', [ENGINE_RUN_MARKER]: '1' });
  const binary = services.config.CLAUDE_CODE_BINARY;
  // Nothing on stdin: the CLI can never stop to ask (the folder is trusted for this run by its flag).
  const stdio: SpawnOptions['stdio'] = ['ignore', 'pipe', 'pipe'];
  const child =
    seam.confine === undefined
      ? (seam.spawn ?? defaultSpawn)(binary, args, { cwd: project.dir, env, stdio, windowsHide: true })
      : (
          await seam.confine.spawn(
            binary,
            args,
            { cwd: project.dir, env, stdio },
            { signIn, readable: [], writable: [], loopback: [], expose: [] },
          )
        ).child;
  // Listened to at once: a CLI that cannot start says so on `error` before anything else here runs.
  const output = collect(child);
  const id = randomUUID();
  const startedAt = services.now();
  const row: Row = {
    id,
    session_id: session.id,
    target,
    state: 'running',
    started_at: startedAt,
    ended_at: null,
    exit_code: null,
    error: null,
    stderr_tail: null,
    findings: null,
  };
  try {
    await asOwner(services, owner, (db) => rowsOf(db).insertInto('code_ultrareviews').values(row).execute());
  } catch (error) {
    await stopChild(child, true);
    throw error;
  }
  follow(services, owner, session, { id, child, output, signIn, minutes, seam });
  services.log.info({ sessionId: session.id, reviewId: id, target }, 'sessions: Ultrareview started');
  // The data trail's row: the review went out (a failed write is logged; the review runs on, registered above).
  await governed.done().catch((error: unknown) => {
    services.log.warn({ err: error, sessionId: session.id }, 'sessions: an Ultrareview’s trail row was not written');
  });
  return reviewView(row);
}

interface Output {
  /** What it printed on stdout, capped. */
  out(): string;
  /** The end of what it printed on stderr. */
  tail(): string;
  /** Its exit code, or why it could not start. */
  readonly exit: Promise<{ readonly code: number | null; readonly error: string | null }>;
}

function collect(child: ChildProcess): Output {
  let out = '';
  let tail = '';
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    if (out.length < STDOUT_CAP) out = (out + chunk).slice(0, STDOUT_CAP);
  });
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    tail = (tail + chunk).slice(-STDERR_TAIL);
  });
  const exit = new Promise<{ code: number | null; error: string | null }>((resolve) => {
    child.once('error', (error) => {
      resolve({ code: null, error: error.message });
    });
    child.once('close', (code) => {
      resolve({ code, error: null });
    });
  });
  return { out: () => out, tail: () => tail, exit };
}

/** Follows the CLI until it ends, then writes its row; registers it so it can be stopped. */
function follow(
  services: AppServices,
  owner: SessionOwner,
  session: AgentSession,
  run: {
    readonly id: string;
    readonly child: ChildProcess;
    readonly output: Output;
    readonly signIn: EngineSignIn;
    readonly minutes: number;
    readonly seam: UltrareviewSeams;
  },
): void {
  const { id, child, output, minutes, seam } = run;
  const registry = registryOf(services);
  const redactor = redactorFor(run.signIn);
  const scrub = (text: string): string => redactor.scrub(text);
  let stopped: string | null = null;
  let timedOut = false;
  let resolveDone: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });
  const entry: Running = {
    id,
    projectId: session.projectId,
    stop(reason) {
      stopped ??= reason;
      void stopChild(child, false);
    },
    done,
  };
  registry.set(session.id, entry);
  // The CLI gives up at its own `--timeout`; this is the backstop for one that does not.
  const timer = setTimeout(
    () => {
      timedOut = true;
      void stopChild(child, false);
    },
    minutes * 60_000 + (seam.graceMs ?? 60_000),
  );
  timer.unref();
  // Its session deleted some other way than the project's release (the row goes with it): stop paying for it.
  const watcher = setInterval(() => {
    void asOwner(services, owner, (db) =>
      rowsOf(db).selectFrom('code_ultrareviews').select('id').where('id', '=', id).executeTakeFirst(),
    )
      .then((found) => {
        if (found === undefined) entry.stop('The session was deleted, so its review was stopped.');
      })
      .catch(() => undefined);
  }, seam.watchMs ?? 30_000);
  watcher.unref();
  void output.exit.then(async ({ code, error: spawnError }) => {
    clearTimeout(timer);
    clearInterval(watcher);
    const stderr = scrub(output.tail()).trim();
    const ok = stopped === null && !timedOut && spawnError === null && code === 0;
    const error = ok
      ? null
      : (stopped ??
        (timedOut
          ? `The review did not finish within ${String(minutes)} minutes, so it was stopped (starting it again starts a new review, which counts as a run).`
          : spawnError !== null
            ? `Claude Code could not be started: ${scrub(spawnError)}`
            : failureText(code, stderr)));
    const set = {
      state: ok ? ('done' as const) : ('failed' as const),
      ended_at: services.now(),
      exit_code: stopped !== null || timedOut ? null : code,
      error: error === null ? null : error.slice(0, ERROR_CAP),
      stderr_tail: ok || stderr === '' ? null : stderr,
      findings: ok ? scrub(output.out()).slice(0, STDOUT_CAP) : null,
    };
    try {
      await asOwner(services, owner, (db) =>
        rowsOf(db)
          .updateTable('code_ultrareviews')
          .set(set)
          .where('id', '=', id)
          .where('state', '=', 'running')
          .execute(),
      );
      services.log.info(
        { sessionId: session.id, reviewId: id, state: set.state, exitCode: set.exit_code },
        'sessions: Ultrareview ended',
      );
    } catch (failure) {
      services.log.warn(
        { err: failure, sessionId: session.id, reviewId: id },
        'sessions: an Ultrareview’s end was not kept',
      );
    } finally {
      if (registry.get(session.id) === entry) registry.delete(session.id);
      resolveDone();
    }
  });
}

/** A row still `running` when this process starts was cut off by a restart: its findings were lost. */
export async function failInterruptedUltrareviews(services: AppServices): Promise<number> {
  const rows = await rowsOf(services.db)
    .updateTable('code_ultrareviews')
    .set({
      state: 'failed',
      ended_at: services.now(),
      error:
        'The server restarted during the review, so its findings were lost (the review in the cloud may have finished, and it counts as a run).',
    })
    .where('state', '=', 'running')
    .executeTakeFirst();
  return Number(rows.numUpdatedRows);
}

/** Stops every review of `projectId`'s sessions (the project is being deleted; their rows go with it). */
export function releaseProjectUltrareviews(services: AppServices, projectId: string): ProjectRelease | null {
  let stopped = 0;
  for (const entry of registryOf(services).values()) {
    if (entry === 'starting' || entry.projectId !== projectId) continue;
    entry.stop('The project was deleted, so its review was stopped.');
    stopped += 1;
  }
  return stopped === 0 ? null : { kind: 'removed', module: 'sessions', removed: { ultrareviews: stopped } };
}

/** Stops every running review and waits (a few seconds at most) for their rows: the server is closing. */
export async function stopAllUltrareviews(services: AppServices, waitMs = 8_000): Promise<void> {
  const running = [...registryOf(services).values()].filter((entry): entry is Running => entry !== 'starting');
  if (running.length === 0) return;
  for (const entry of running)
    entry.stop('The server stopped during the review, so its findings were lost (it counts as a run).');
  await Promise.race([
    Promise.all(running.map((entry) => entry.done)),
    new Promise<void>((resolve) => setTimeout(resolve, waitMs).unref()),
  ]);
}

/** Whether a review runs for the session in this process (a proof's view). */
export const ultrareviewRunning = (services: AppServices, sessionId: string): boolean =>
  registryOf(services).has(sessionId);

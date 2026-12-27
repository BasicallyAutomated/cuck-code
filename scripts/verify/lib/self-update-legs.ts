/**
 * verify-self-update's legs that run on the throwaway site (PLAN § 7.3): each drives the REAL app (its sessions,
 * its deploy card, its drain and resume), the site's REAL runner (a systemd unit) and the REAL watchdog on the third
 * machine, and judges from what happened: the runner's journal, what the app's model read, the steps its turn wrote,
 * the container that served, the alerts that arrived. A mutant or negative control is the same leg with one
 * protection taken away (an app seam, a runner or watchdog mutant, a config line); the leg must then fail.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { JobView } from '../../../deploy-runner/src/types.ts';
import { ALREADY_BACK, WATCHDOG_DID_IT } from '../../../deploy-runner/src/executor.ts';
import { REQUIRED_OUTCOMES, SELF_UPDATE_VERIFY } from './self-update-result.ts';
import {
  exactlyOnce,
  finishedTags,
  OUTCOME,
  stepsOf,
  tagOfTurn,
  textOf,
  type ApprovalRequest,
  type ProofApp,
  type StandInVendor,
} from './self-update-app.ts';
import {
  appDb,
  Authenticator,
  buildOf,
  compose,
  docker,
  holdLock,
  hubClient,
  imageId,
  job,
  jobs,
  lastWatched,
  lockHeld,
  query,
  ROOT,
  run,
  runnerConfig,
  serving,
  settledJob,
  signalRunner,
  sleep,
  startRunner,
  StatusPage,
  until,
  watchdogConfig,
  writeEnv,
  type Flavor,
  type ProofRepo,
  type Received,
  type SiteSettings,
  type WatchdogControl,
} from './self-update-site.ts';

export interface World {
  readonly s: SiteSettings;
  readonly repo: ProofRepo;
  readonly app: ProofApp;
  readonly codes: Authenticator;
  readonly status: StatusPage;
  readonly sink: { readonly received: Received[] };
  readonly vendor: StandInVendor;
  readonly watchdog: WatchdogControl;
  readonly projectId: string;
  readonly pin: string;
  readonly sinkUrl: string;
  readonly vendorUrl: string;
  /** commit → the flavor it was made with (the first commit: ok). */
  readonly flavors: Map<string, string>;
  readonly state: {
    runnerMutant: string | null;
    versionCheck: boolean;
    planCheck: boolean;
    watchdogMutant: string | null;
    flags: string;
    grace: string;
  };
}

export interface LegResult {
  readonly ok: boolean;
  readonly evidence: string;
}

/** A leg's extra evidence by turn tag (what it measured on the way). */
const evidenceOf = new Map<string, string>();

const verdict = (failures: readonly string[], good: string): LegResult =>
  failures.length === 0 ? { ok: true, evidence: good } : { ok: false, evidence: failures.join('; ') };

// ---------------------------------------------------------------------------------------------- the site's knobs

/** The proof commit the serving container's image was built from (its commit label, which bin/build sets). */
export function running(w: World): Promise<string> {
  const now = serving(w.s);
  if (now === null) return Promise.reject(new Error('nothing serves the proof site'));
  const commit = docker('image', 'inspect', '-f', '{{index .Config.Labels "org.cuckcode.commit"}}', now.image).trim();
  if (!w.flavors.has(commit))
    return Promise.reject(new Error(`the serving image's commit ${commit || 'is none'}: not a proof commit`));
  return Promise.resolve(commit);
}

/** The app's proof seams and stop grace (the site's .env), applied by recreating its container when they change. */
export async function setApp(w: World, flags: string, grace = '180s'): Promise<void> {
  if (w.state.flags === flags && w.state.grace === grace) return;
  writeEnv(w.s, { flags, grace, vendorUrl: w.vendorUrl, token: w.app.token });
  compose(w.s, 'up', '-d', '--no-build');
  w.state.flags = flags;
  w.state.grace = grace;
  await w.app.ready();
}

/** The runner as the leg needs it; waits until the watchdog has polled the restarted runner (the fence). */
export async function setRunner(
  w: World,
  o: { mutant?: string | null; versionCheck?: boolean; planCheck?: boolean } = {},
): Promise<void> {
  const want = { mutant: o.mutant ?? null, versionCheck: o.versionCheck ?? true, planCheck: o.planCheck ?? true };
  const st = w.state;
  if (st.runnerMutant === want.mutant && st.versionCheck === want.versionCheck && st.planCheck === want.planCheck)
    return;
  try {
    await startRunner(
      w.s,
      runnerConfig(w.s, { pin: w.pin, versionCheck: want.versionCheck, planCheck: want.planCheck, sinkUrl: w.sinkUrl }),
      want.mutant,
    );
  } catch (error) {
    // The next leg starts it again from nothing.
    st.runnerMutant = 'not running';
    throw error;
  }
  st.runnerMutant = want.mutant;
  st.versionCheck = want.versionCheck;
  st.planCheck = want.planCheck;
  await fenced(w);
}

export const fenced = (w: World): Promise<true> => {
  const since = Date.now();
  return until('the watchdog to poll the runner', () => (lastWatched(w.s) > since ? true : null), 60_000);
};

export async function setWatchdog(w: World, mutant: string | null): Promise<void> {
  if (w.state.watchdogMutant === mutant) return;
  await w.watchdog.up(watchdogConfig(w.s, w.pin, w.sinkUrl), mutant);
  w.state.watchdogMutant = mutant;
  await fenced(w);
}

const CLEARANCE = (s: SiteSettings): string => path.join(s.dataDir, 'self-update-clearance.json');

/** The proof app's own clearance (a fixture: it lets the proof app update itself; the real one is this run's result). */
export function clearance(w: World, on: boolean): void {
  const file = CLEARANCE(w.s);
  if (!on) {
    run('rm', ['-f', file]);
    return;
  }
  const outcomes = REQUIRED_OUTCOMES.map((id) => ({ id, passed: true }));
  writeFileSync(
    file,
    JSON.stringify({
      verify: SELF_UPDATE_VERIFY,
      run: 'proof-site-fixture',
      passedAt: new Date().toISOString(),
      outcomes,
    }),
    {
      mode: 0o600,
    },
  );
  run('chown', ['10001:10001', file]);
}

/**
 * Back to the site's normal state after any leg or mutant: the honest runner, watchdog and app, the clearance, no job
 * open or unconfirmed, and a healthy version running (a mutant that let a bad version through is rolled back here).
 */
export async function normal(w: World): Promise<string[]> {
  const notes: string[] = [];
  await setRunner(w);
  await setWatchdog(w, null);
  await setApp(w, '', '180s');
  clearance(w, true);
  for (let round = 0; round < 6; round += 1) {
    const open = (await jobs(w.s)).filter((j) => !['succeeded', 'rolled_back', 'aborted'].includes(j.status));
    if (open.length === 0) break;
    for (const j of open) {
      if (j.status === 'running' || j.status === 'rolling_back') await settledJob(w.s, j.id);
      else if (j.status === 'deployed') {
        const bad = (w.flavors.get(w.repo.commitOf(j.version) ?? '') ?? 'ok') !== 'ok';
        if (bad)
          await hubClient(w.s).call('POST', `/v1/jobs/${j.id}/rollback`, {
            actor: 'verify',
            why: 'cleaning up after a mutant',
          });
        else await hubClient(w.s).call('POST', `/v1/jobs/${j.id}/confirm`, { actor: 'verify' });
        notes.push(`${bad ? 'rolled back' : 'confirmed'} ${j.version}`);
      } else if (j.status === 'failed') {
        await w.status.signIn();
        const view = await w.status.job(j.id);
        await w.status.rollback(j.id, view.rollbackChoice === null ? 'image' : 'restore');
        notes.push(`a person chose ${view.rollbackChoice === null ? 'image' : 'restore'} for failed ${j.version}`);
      }
      await settledJob(w.s, j.id).catch(() => null);
    }
  }
  await w.app.ready();
  return notes;
}

// ---------------------------------------------------------------------------------------------- one deploy, from a turn

export interface Sample {
  readonly at: number;
  readonly held: boolean | null;
  readonly image: string | null;
  readonly status: string | null;
}

export interface Trace {
  readonly tag: string;
  readonly from: string;
  readonly commit: string;
  readonly sessionId: string;
  readonly card: ApprovalRequest;
  readonly job: JobView | null;
  readonly samples: readonly Sample[];
  /** When each model call of this turn was made. */
  readonly calls: readonly number[];
  /** The outcome the turn's model read, or null. */
  readonly heard: string | null;
  readonly steps: readonly { readonly n: number; readonly at: number }[];
  readonly transcript: string;
  readonly failures: string[];
}

export interface DeployHooks {
  /** Checks of the card before the person answers it; any problem stops here (the card is declined). */
  readonly card?: (
    card: ApprovalRequest,
    data: Record<string, unknown>,
    t: { from: string; commit: string },
  ) => string[];
  /** Runs once the runner has the job (a leg kills or stops the runner here). */
  readonly job?: (jobId: string) => Promise<void>;
  /** How long to wait for the model to read the outcome after the job settled. */
  readonly hearMs?: number;
}

const tagOf = (subject: string): string =>
  `${subject.replace(/[^a-z0-9]+/g, '-').slice(0, 20)}-${randomUUID().slice(0, 6)}`;

/**
 * A deploy as the person makes it: a session's turn asks for `flavor` (a new commit on top of what runs), the card is
 * read, the person accepts it with a fresh code, and the deploy is followed to its end while the site is sampled each
 * second (held? which image serves? the job's status).
 */
export async function deployFromTurn(
  w: World,
  subject: string,
  flavor: Flavor,
  hooks: DeployHooks = {},
): Promise<Trace> {
  const failures: string[] = [];
  const from = await running(w);
  const commit = w.repo.commit(from, subject, flavor);
  w.flavors.set(commit, flavor.flavor);
  const tag = tagOf(subject);
  const sessionId = await w.app.openSession(w.projectId);
  const allowing = w.app.allowPrompts();
  const samples: Sample[] = [];
  let jobId: string | null = null;
  const sampler = setInterval(() => {
    void (async () => {
      const held = await w.app.held().catch(() => null);
      const image = ((): string | null => {
        try {
          return serving(w.s)?.image ?? null;
        } catch {
          return null;
        }
      })();
      const view = jobId === null ? null : await job(w.s, jobId).catch(() => null);
      const status = view?.status ?? null;
      samples.push({ at: Date.now(), held, image, status });
    })();
  }, 1000);

  const calls = (): number[] => w.vendor.requests.filter((r) => tagOfTurn(r) === tag).map((r) => r.at);
  let card: ApprovalRequest | undefined;
  let view: JobView | null = null;
  try {
    await w.app.send(sessionId, `[S:${tag}] deploy ${commit}`);
    card = await w.app.cardFor(buildOf(commit), sessionId);
    const data = ((card.preview as { data?: unknown }).data ?? {}) as Record<string, unknown>;
    const problems = hooks.card?.(card, data, { from, commit }) ?? [];
    if (problems.length > 0) {
      failures.push(...problems);
      await w.app.decide(card, 'reject', null);
    } else {
      const pressedAt = Date.now() - 1000;
      const pressed = await w.app.decide(card, 'approve', await w.codes.fresh());
      if (pressed.status !== 200)
        failures.push(
          `the person's accept answered ${String(pressed.status)}: ${JSON.stringify(pressed.json).slice(0, 300)}`,
        );
      const found = await until(
        'the runner to have the job',
        async () =>
          (await jobs(w.s)).find((j) => j.version === buildOf(commit) && Date.parse(j.createdAt) >= pressedAt) ?? null,
        60_000,
      ).catch(() => null);
      if (found === null)
        failures.push(
          `the runner never had a job for the accepted card (the session was told: ${deployTexts(w, sessionId) || 'nothing'})`,
        );
      else {
        jobId = found.id;
        await hooks.job?.(found.id);
        view = await settledJob(w.s, found.id);
      }
    }
    const end = Date.now() + (hooks.hearMs ?? 180_000);
    while (Date.now() < end) {
      if (w.vendor.requests.some((r) => tagOfTurn(r) === tag && OUTCOME.test(textOf(r)))) break;
      await sleep(1000);
    }
  } finally {
    clearInterval(sampler);
    allowing.stop();
    finishedTags.add(tag);
  }
  const heardRequest = w.vendor.requests.find((r) => tagOfTurn(r) === tag && OUTCOME.test(textOf(r)));
  const heard = heardRequest === undefined ? null : (OUTCOME.exec(textOf(heardRequest))?.[0] ?? null);
  await sleep(3000);
  // What the turn's model was sent last (kept with the run for a person reading a failure; --keep keeps it after).
  mkdirSync(path.join(w.s.stateDir, 'turns'), { recursive: true, mode: 0o700 });
  writeFileSync(
    path.join(w.s.stateDir, 'turns', `${tag}.json`),
    JSON.stringify(w.vendor.requests.filter((r) => tagOfTurn(r) === tag).slice(-3), null, 1),
    { mode: 0o600 },
  );
  return {
    tag,
    from,
    commit,
    sessionId,
    card: card,
    job: view,
    samples,
    calls: calls(),
    heard,
    steps: stepsOf(w.s, tag),
    transcript: await w.app.transcript(sessionId).catch(() => ''),
    failures,
  };
}

/**
 * Whether a deploy notice ending in `what` is in the session's saved reply: the events of its turns the app keeps for
 * a page that comes back (agent_turn_events), which is what a person sees in the session afterwards.
 */
function savedNotice(w: World, sessionId: string, what: string): number | null {
  const at = query(appDb(w.s), `select event, created_at from agent_turn_events where session_id = '${sessionId}'`)
    .filter((r) => {
      const event = JSON.parse(String(r['event'])) as { type?: string; text?: string };
      const text = event.text ?? '';
      return (
        event.type === 'text.delta' &&
        /\[deploy\] cc-[0-9a-f]{12} → cc-[0-9a-f]{12}: /.test(text) &&
        text.includes(what)
      );
    })
    .map((r) => Date.parse(String(r['created_at'])));
  return at.length === 0 ? null : Math.min(...at);
}

/** What the app told a session about deploys, in its saved reply (for a failure's evidence). */
function deployTexts(w: World, sessionId: string): string {
  return query(appDb(w.s), `select event from agent_turn_events where session_id = '${sessionId}' order by seq`)
    .map((r) => JSON.parse(String(r['event'])) as { type?: string; text?: string })
    .filter((e) => e.type === 'text.delta' && /deploy/i.test(e.text ?? ''))
    .map((e) => (e.text ?? '').trim())
    .join(' | ')
    .slice(0, 500);
}

/** When the engine's journal (engine-journal.db) says each turn of `sessionId` paused for a drain. */
function drainsOf(w: World, sessionId: string): number[] {
  return query(
    path.join(w.s.dataDir, 'engine-journal.db'),
    "select at, record from agent_journal where kind = 'turn.paused'",
  )
    .filter((r) => {
      const record = JSON.parse(String(r['record'])) as { sessionId?: string; reason?: string };
      return record.sessionId === sessionId && record.reason === 'drain';
    })
    .map((r) => Number(r['at']));
}

const stepWindow = (view: JobView | null, name: string): [number, number] | null => {
  const step = view?.steps.find((s) => s.name === name);
  if (step?.startedAt == null || step.endedAt == null) return null;
  return [Date.parse(step.startedAt), Date.parse(step.endedAt)];
};

/** Confirms a deployed job now (its `:rollback` released), unless the runner already did or it is no longer deployed. */
const confirm = async (w: World, view: JobView | null): Promise<void> => {
  if (view === null) return;
  const now = await job(w.s, view.id).catch(() => null);
  if (now?.status !== 'deployed') return;
  await hubClient(w.s)
    .call('POST', `/v1/jobs/${view.id}/confirm`, { actor: 'verify' })
    .catch(() => undefined);
};

/** The card is the code's: from → to, the commits, what it says of the migrations, and the code field. */
function cardIsTheCodes(t: { from: string; commit: string }, subject: string, reversible: boolean) {
  return (card: ApprovalRequest, data: Record<string, unknown>): string[] => {
    const problems: string[] = [];
    if ((card.preview as { kind?: string }).kind !== 'self_deploy')
      problems.push(`the card is a ${String((card.preview as { kind?: string }).kind)}`);
    if (data['from'] !== buildOf(t.from) || data['to'] !== buildOf(t.commit))
      problems.push(
        `the card says ${String(data['from'])} → ${String(data['to'])}, not ${buildOf(t.from)} → ${buildOf(t.commit)}`,
      );
    const subjects = ((data['commits'] ?? []) as { subject?: string }[]).map((c) => c.subject);
    if (!subjects.includes(subject)) problems.push(`the card's commits do not list "${subject}"`);
    if (data['reversible'] !== reversible) problems.push(`the card says reversible=${String(data['reversible'])}`);
    if (!reversible && (typeof data['snapshot'] !== 'string' || data['snapshot'] === ''))
      problems.push('the card names no snapshot');
    if (data['codeRequired'] !== true || card.fields?.properties['code'] === undefined)
      problems.push('the card asks for no authenticator code');
    return problems;
  };
}

// ---------------------------------------------------------------------------------------------- the legs

/**
 * self-happy: the card from → to, the commits and "reversible"; accepted with a code; the sessions run on through the
 * build, drain at the restart (a `:drain` checkpoint on the old version), are held while the gate runs on the new
 * one, and resume on it; every step once; the outcome is in the transcript and read by the resumed turn.
 * Mutants (app seams): pause-at-submit, no-recover, report-before-resume. Control: no-stop-grace (compose's grace taken away, 0 s).
 */
export async function selfHappy(w: World, mutant: string | null): Promise<LegResult> {
  const flags =
    {
      'pause-at-submit': '--mutant=pauseAtSubmit',
      'no-recover': '--mutant=noRecover',
      'report-before-resume': '--mutant=reportBeforeResume',
    }[mutant ?? ''] ?? '';
  // The control takes the stop grace away entirely (0 s: SIGKILL right behind the SIGTERM). Docker's default 10 s
  // would not show it: the engine's own drain waits at most DRAIN_WAIT_MS (5 s, server/features/engine/local.ts)
  // for a step boundary, and the proof's steps take 2 s.
  await setApp(w, flags, mutant === 'no-stop-grace' ? '0s' : '180s');
  const subject = `self-happy ${mutant ?? 'as built'}`;
  const t = await deployFromTurn(
    w,
    subject,
    { flavor: 'ok', migrations: [`create table proof_happy_${randomUUID().slice(0, 8)} (id text primary key);\n`] },
    { card: (card, data, at) => cardIsTheCodes(at, subject, true)(card, data) },
  );
  const f = t.failures;
  if (t.job?.status !== 'deployed') f.push(`the job ended ${t.job?.status ?? 'nowhere'} (${t.job?.reason ?? ''})`);
  const build = stepWindow(t.job, 'pre-gate:build');
  if (build === null) f.push('no build step ran');
  else {
    const during = t.samples.filter((x) => x.at >= build[0] && x.at <= build[1]);
    if (during.some((x) => x.held === true)) f.push('the sessions were held during the build');
    // A step started inside the build, or one started just before it that ran into it.
    if (!t.steps.some((x) => x.at >= build[0] - 3000 && x.at <= build[1]))
      f.push('the turn made no step during the build');
  }
  const newImage = imageId(`${w.s.image}:${buildOf(t.commit)}`);
  const deployedAt =
    t.job?.deployedAt === null || t.job?.deployedAt === undefined ? null : Date.parse(t.job.deployedAt);
  const newUp = t.samples.find((x) => x.image === newImage)?.at ?? null;
  if (newUp === null || deployedAt === null) f.push('the new version never served before the job settled');
  else {
    // The new process's own account of the hold (its log): it held the sessions from its start until the runner
    // reported the gate passed, and only then resumed them.
    const log = w.app.logLines();
    const holding = log.find((l) => l.msg.includes('sessions wait for its health gate'))?.time ?? null;
    const resuming = log.find((l) => l.msg.includes('deploy deployed: resuming sessions'))?.time ?? null;
    if (holding === null) f.push('the new process never said it held the sessions for the gate');
    else if (holding > deployedAt) f.push('the new process held the sessions only after the gate had passed');
    if (resuming === null) f.push('the new process never resumed the sessions');
    else if (resuming < deployedAt) f.push('the new process resumed the sessions before the gate passed');
    const gate = t.samples.filter((x) => x.image === newImage && x.at < deployedAt - 1000 && x.held !== null);
    if (gate.some((x) => x.held === false)) f.push('the new process ran its sessions before the health gate passed');
    evidenceOf.set(
      t.tag,
      `held ${holding === null || resuming === null ? '?' : `${String(Math.round((resuming - holding) / 100) / 10)} s`} (${String(gate.length)} samples held)`,
    );
    if (t.calls.some((at) => at > newUp + 2000 && at < (resuming ?? deployedAt)))
      f.push('the drained turn made a model call before the gate passed');
    if (!t.calls.some((at) => at > deployedAt)) f.push('the turn never resumed after the update went live');
  }
  // The drain: the engine's own journal records the turn paused at a step boundary (`turn.paused`, reason drain), on the
  // old version (before the new one served).
  const drains = drainsOf(w, t.sessionId);
  if (drains.length === 0) f.push('the engine journal has no drain of the turn (it did not pause at a step boundary)');
  else if (newUp !== null && !drains.some((at) => at < newUp)) f.push('the turn drained, but not on the old version');
  const once = exactlyOnce(t.steps.map((x) => x.n));
  if (t.steps.length === 0) f.push('the turn wrote no steps');
  else if (once !== null) f.push(`a step was lost or ran twice: ${once}`);
  if (!t.heard?.endsWith(': live'))
    f.push(`the resumed turn's model never read "live" (it read ${t.heard ?? 'nothing'})`);
  const noticeAt = savedNotice(w, t.sessionId, ': live.');
  if (noticeAt === null) f.push("the outcome is not in the session's saved reply (the stream a page replays)");
  // The new process's own order (its log, written line by line): the sessions resumed, then the session was told.
  const order = w.app.logLines().map((l) => l.msg);
  const resumedLine = order.findIndex((m) => m.includes('deploy deployed: resuming sessions'));
  const toldLine = order.findIndex((m) => m.includes('deploy deployed: told the session that asked'));
  if (toldLine < 0) f.push('the new process never said it told the session');
  else if (resumedLine < 0 || toldLine < resumedLine) f.push('the outcome was told before the sessions resumed');
  await confirm(w, t.job);
  return verdict(
    f,
    `${buildOf(t.from)} → ${buildOf(t.commit)} deployed; ${String(t.steps.length)} steps each once; drained on the old version, ${evidenceOf.get(t.tag) ?? 'held'} by the new one, resumed; read "${t.heard ?? ''}"`,
  );
}

/** build-fails: a commit that does not build is aborted at the build, the old version serves, the sessions never pause. */
export async function buildFails(w: World, mutant: string | null): Promise<LegResult> {
  await setRunner(w, { mutant: mutant === 'build-exit-ignored' ? 'build-exit-ignored' : null });
  const before = serving(w.s);
  const t = await deployFromTurn(w, `build-fails ${mutant ?? 'as built'}`, { flavor: 'ok', brokenBuild: true });
  const f = t.failures;
  if (t.job?.status !== 'aborted')
    f.push(`the job ended ${t.job?.status ?? 'nowhere'}, not aborted (${t.job?.reason ?? ''})`);
  else if (!(t.job.reason ?? '').includes('build')) f.push(`aborted, but not at the build: ${t.job.reason ?? ''}`);
  const after = serving(w.s);
  if (before?.container !== after?.container || before?.image !== after?.image) f.push('the serving container changed');
  if (t.samples.some((x) => x.held === true)) f.push('the sessions were held');
  if (!t.heard?.endsWith('stopped before changing anything'))
    f.push(`the turn read ${t.heard ?? 'nothing'}, not "stopped before changing anything"`);
  return verdict(
    f,
    `aborted at ${t.job?.reason ?? ''}; the old container served throughout; the turn read "${t.heard ?? ''}"`,
  );
}

/**
 * gate-fails: a version that boots but is never ready (a migration it never applies: /readyz says pending) is rolled
 * back, and so is one that serves another build id; the turn resumes on the old version and is told.
 * Mutant version-check-removed: the runner's gate without its version check lets the wrong build through.
 */
export async function gateFails(w: World, mutant: string | null): Promise<LegResult> {
  await setRunner(w, { mutant: mutant === 'version-check-removed' ? 'version-check-removed' : null });
  const f: string[] = [];
  const evidence: string[] = [];
  for (const flavor of ['unready', 'wrongbuild']) {
    const from = await running(w);
    const t = await deployFromTurn(w, `gate-fails ${flavor} ${mutant ?? 'as built'}`, {
      flavor,
      ...(flavor === 'unready'
        ? { migrations: [`create table proof_never_${randomUUID().slice(0, 8)} (id text);\n`] }
        : {}),
    });
    f.push(...t.failures);
    if (t.job?.status !== 'rolled_back')
      f.push(`${flavor}: the job ended ${t.job?.status ?? 'nowhere'}, not rolled back`);
    if ((await running(w)) !== from) f.push(`${flavor}: ${buildOf(await running(w))} runs, not ${buildOf(from)}`);
    if (!t.heard?.endsWith('rolled back'))
      f.push(`${flavor}: the turn read ${t.heard ?? 'nothing'}, not "rolled back"`);
    if (!t.calls.some((at) => at > Date.parse(t.job?.updatedAt ?? '0') - 5000))
      f.push(`${flavor}: the turn did not resume on the old version`);
    evidence.push(`${flavor}: ${t.job?.status ?? '?'} (${(t.job?.reason ?? '').slice(0, 80)})`);
  }
  return verdict(f, evidence.join('; '));
}

/** A copy of the data folder the verify takes and puts back itself (a mutant may leave the data changed). */
async function guardData(w: World): Promise<string> {
  const dir = path.join(w.s.stateDir, `guard-${randomUUID().slice(0, 8)}`);
  run(path.join(ROOT, 'packaging/self-update/bin/snapshot'), ['--site', w.s.siteFile, dir]);
  compose(w.s, 'start', w.s.service);
  await w.app.ready();
  return dir;
}

async function putDataBack(w: World, dir: string, commit: string, last: boolean): Promise<void> {
  run(path.join(ROOT, 'packaging/self-update/bin/restore'), ['--site', w.s.siteFile, dir]);
  docker('tag', `${w.s.image}:${buildOf(commit)}`, `${w.s.image}:latest`);
  compose(w.s, 'up', '-d', '--no-build');
  await w.app.ready();
  // bin/restore keeps what it replaced beside the copy; this copy and that are the verify's own.
  for (const aside of run('sh', ['-c', 'ls -d "$1".replaced-* 2>/dev/null || true', 'sh', dir]).split('\n'))
    if (aside !== '') run('rm', ['-rf', aside]);
  if (last) run('rm', ['-rf', dir]);
}

const proofRows = (w: World): string =>
  JSON.stringify(query(appDb(w.s), 'select id, note from proof_rows order by id'));
const appliedMigrations = (w: World): string[] =>
  query(appDb(w.s), "select module || '/' || name as m from schema_migrations").map((r) => String(r['m']));

/**
 * not-reversible: a version with a migration that drops a table is announced as such (no undo, the snapshot named,
 * the code asked); the runner copies the data cold, the version migrates and fails its gate (it serves another build
 * id), and the rollback restores the copy before the old images: the dropped rows are back, its migration is not
 * recorded, and the deploy record (self-deploy.json) survived the restore. And a request whose plan hides the
 * migration (sent to the runner with the app's secret and a valid code, as a forged card would) stops at the
 * plan-check before anything changes.
 * Mutants: restore-skipped, all-reversible (runner), agent-plan-trusted (the app's desk takes the agent's plan),
 * plan-check-removed (the runner has no plan-check pre-gate).
 */
export async function notReversible(w: World, mutant: string | null): Promise<LegResult> {
  const runnerMutant = mutant === 'restore-skipped' || mutant === 'all-reversible' ? mutant : null;
  await setRunner(w, { mutant: runnerMutant, planCheck: mutant !== 'plan-check-removed' });
  await setApp(w, mutant === 'agent-plan-trusted' ? '--mutant=agentPlanTrusted' : '');
  const f: string[] = [];
  const guard = await guardData(w);
  const rowsBefore = proofRows(w);
  const intact = (): boolean => {
    try {
      return proofRows(w) === rowsBefore && !appliedMigrations(w).some((m) => m.includes('proof_not_reversible'));
    } catch {
      return false;
    }
  };
  const forgedOut: { end: JobView | null } = { end: null };
  try {
    const subject = `not-reversible ${mutant ?? 'as built'}`;
    const t = await deployFromTurn(
      w,
      subject,
      { flavor: 'wrongbuild', migrations: ['drop table proof_rows;\n'] },
      {
        card: (card, data, at) => {
          const problems = cardIsTheCodes(at, subject, false)(card, data);
          const migrations = (data['migrations'] ?? []) as { name: string; reversible: boolean }[];
          if (!migrations.some((m) => m.name.includes('proof_not_reversible') && !m.reversible))
            problems.push('the card does not name the drop as not reversible');
          return problems;
        },
      },
    );
    f.push(...t.failures);
    if (t.failures.length === 0) {
      const view = t.job;
      if (view?.status !== 'rolled_back') f.push(`the job ended ${view?.status ?? 'nowhere'}, not rolled back`);
      const steps = (view?.steps ?? []).map((x) => `${x.name}:${x.status}`);
      if (!steps.includes('snapshot:done')) f.push('no cold snapshot was taken');
      if (!steps.includes('rollback-restore:done')) f.push('the snapshot was not restored');
      if (!intact()) f.push('the rows or the recorded migrations are not what they were before the deploy');
      const record = path.join(w.s.dataDir, 'self-deploy.json');
      if (!existsSync(record) || !readFileSync(record, 'utf8').includes(buildOf(t.commit)))
        f.push('self-deploy.json did not survive the restore');
      if (!t.heard?.endsWith('rolled back')) f.push(`the turn read ${t.heard ?? 'nothing'}`);
    }
    if (!intact()) await putDataBack(w, guard, await running(w), false);
    // The forged plan: the same kind of version, its migration hidden from the plan the runner is given.
    const from = await running(w);
    const forged = w.repo.commit(from, `not-reversible forged plan ${mutant ?? ''}`, {
      flavor: 'wrongbuild',
      migrations: ['drop table proof_rows;\n'],
    });
    w.flavors.set(forged, 'wrongbuild');
    const admitted = (await hubClient(w.s).call('POST', '/v1/jobs', {
      targetId: w.s.targetId,
      version: buildOf(forged),
      plan: {},
      acceptance: {
        approvalId: `deploy-${randomUUID()}`,
        acceptedBy: 'local-user',
        acceptedAt: new Date().toISOString(),
        code: await w.codes.fresh(),
      },
      unattended: false,
      outOfOffice: false,
      self: { from, to: forged },
    })) as JobView;
    const forgedEnd = await settledJob(w.s, admitted.id);
    forgedOut.end = forgedEnd;
    if (forgedEnd.status !== 'aborted' || !(forgedEnd.reason ?? '').includes('plan-check'))
      f.push(
        `the forged plan was not stopped by the plan-check: ${forgedEnd.status} (${(forgedEnd.reason ?? '').slice(0, 160)})`,
      );
    if (!intact()) f.push('the forged plan changed the data');
  } finally {
    await normal(w).catch(() => undefined);
    if (!intact()) await putDataBack(w, guard, await running(w), true).catch(() => undefined);
    else run('rm', ['-rf', guard]);
  }
  return verdict(
    f,
    `cold snapshot, the drop migrated, the gate failed, the copy restored (rows equal, no migration recorded, self-deploy.json kept); the forged plan ${forgedOut.end.status} at ${(forgedOut.end.reason ?? '').slice(0, 80)}`,
  );
}

/**
 * after-deployed: a version that cannot be undone goes live and turns unhealthy inside its confirm window (its page
 * stops answering): the runner never restores by itself, the job waits for a person (`failed` + an alert), and the
 * status page offers both choices; the person then restores the copy there.
 * Mutant restore-after-deployed (runner): restores by itself.
 */
export async function afterDeployed(w: World, mutant: string | null): Promise<LegResult> {
  await setRunner(w, { mutant: mutant === 'restore-after-deployed' ? 'restore-after-deployed' : null });
  const f: string[] = [];
  const t = await deployFromTurn(w, `after-deployed ${mutant ?? 'as built'}`, {
    flavor: 'fades',
    migrations: ['drop table if exists proof_rows;\n'],
  });
  f.push(...t.failures);
  if (t.job?.status !== 'deployed') f.push(`the job ended ${t.job?.status ?? 'nowhere'}, not deployed`);
  const sinkBefore = w.sink.received.length;
  const failed = await until(
    'the job to fail inside its confirm window',
    async () => {
      const view = await job(w.s, t.job?.id ?? '');
      return SETTLED_AFTER.includes(view.status) ? view : null;
    },
    4 * 60_000,
    2000,
  ).catch(() => null);
  if (failed?.status !== 'failed')
    f.push(`after going live the job became ${failed?.status ?? 'nothing'}, not failed (needs a person)`);
  if ((failed?.steps ?? []).some((x) => x.name === 'rollback-restore' && x.status === 'done'))
    f.push('the snapshot was restored by itself after deployed');
  await sleep(5000);
  if (!w.sink.received.slice(sinkBefore).some((r) => /needs a person/i.test(r.body)))
    f.push('no "needs a person" alert arrived');
  if (failed?.status === 'failed') {
    await w.status.signIn();
    const view = await w.status.job(failed.id);
    if (view.rollbackChoice === null) f.push('the status page offers no choice for it');
    const answered = await w.status.rollback(failed.id, 'restore');
    if (answered !== 200) f.push(`the person's restore answered ${String(answered)}`);
    const back = await settledJob(w.s, failed.id).catch(() => null);
    if (back?.status !== 'rolled_back') f.push(`the person's restore ended ${back?.status ?? 'nowhere'}`);
  }
  await normal(w);
  return verdict(
    f,
    `deployed, then failed with "${(failed?.reason ?? '').slice(0, 100)}"; the status page offered restore / image only; restored by the person`,
  );
}
const SETTLED_AFTER = ['failed', 'rolled_back', 'succeeded'];

/**
 * card-rules: a declined card starts nothing; a card whose asking turn has ended stays pending, and the person's accept
 * then still starts the deploy (2026-11-30); a session in Bypass with a trust policy for request_deploy still
 * leaves the card for the person; without the clearance an accepted card starts nothing; a job forged from inside the
 * container with the app's secret but no code is refused (code_required).
 * Every version asked for here does not build, so a protection that fails changes nothing that runs.
 * Mutants: card-bypassed, policy-decides, clearance-ignored (app seams), code-ignored (runner).
 */
export async function cardRules(w: World, mutant: string | null): Promise<LegResult> {
  const flags =
    {
      'card-bypassed': '--mutant=cardBypassed',
      'policy-decides': '--policy-decides',
      'clearance-ignored': '--mutant=clearanceIgnored',
    }[mutant ?? ''] ?? '';
  await setApp(w, flags);
  await setRunner(w, { mutant: mutant === 'code-ignored' ? 'code-ignored' : null });
  const f: string[] = [];
  const passed: string[] = [];
  const from = await running(w);
  const broken = (what: string): string => {
    const commit = w.repo.commit(from, `card-rules ${what} ${mutant ?? ''}`, { flavor: 'ok', brokenBuild: true });
    w.flavors.set(commit, 'ok');
    return commit;
  };
  const jobFor = async (commit: string, since: number): Promise<JobView | null> =>
    (await jobs(w.s)).find((j) => j.version === buildOf(commit) && Date.parse(j.createdAt) >= since) ?? null;
  const ask = async (
    kind: 'C' | 'E',
    commit: string,
    permissionMode = 'acceptEdits',
  ): Promise<{ sessionId: string; card: ApprovalRequest | null }> => {
    const sessionId = await w.app.openSession(w.projectId, permissionMode);
    await w.app.send(sessionId, `[${kind}:${tagOf('card')}] deploy ${commit}`);
    const card = await w.app.cardFor(buildOf(commit), sessionId, 45_000).catch(() => null);
    return { sessionId, card };
  };
  // The person allows each command prompt (request_deploy itself asks first in Auto-edit), never a deploy card.
  const allowing = w.app.allowPrompts();
  const started = Date.now();
  // 1. Declined: nothing.
  const declined = broken('declined');
  const one = await ask('C', declined);
  if (one.card === null) f.push('decline: no card was filed for the person');
  else {
    if (one.card.status !== 'pending') f.push(`decline: the card was ${one.card.status} before the person answered`);
    await w.app.decide(one.card, 'reject', null);
  }
  await sleep(8000);
  if ((await jobFor(declined, started)) !== null) f.push('decline: the runner got a job');
  else passed.push('declined → no job');
  // 2. The turn ended before the person got to the card: it stays pending, and the accept still starts the deploy (its
  // version does not build, so the job stops before changing anything). Settled before step 4 asks again.
  const late = broken('late');
  const two = await ask('E', late);
  if (two.card !== null) {
    await sleep(6000);
    const waiting = (await w.app.cards()).find((c) => c.id === two.card?.id) ?? null;
    if (waiting?.status !== 'pending')
      f.push(`late: once its turn ended the card was ${waiting?.status ?? 'gone'}, not pending`);
    await w.app.decide(two.card, 'approve', await w.codes.fresh());
    const lateJob = await until('a job for the late accept', () => jobFor(late, started), 60_000, 1000).catch(
      () => null,
    );
    if (lateJob === null) f.push('late: an accept after the turn ended started no job');
    else {
      const settled = await settledJob(w.s, lateJob.id).catch(() => null);
      if (settled?.status !== 'aborted')
        f.push(`late: the job ended ${settled?.status ?? 'nowhere'}, not aborted at its broken build`);
      else passed.push('accept after the turn ended → a job (aborted at its broken build)');
      await sleep(3000); // the app sees it settle before the next card is accepted
    }
  } else f.push('late: no card was filed');
  // 3. Auto and Bypass, with a trust policy for request_deploy: still the person's.
  const policy = await w.app.call('POST', '/v1/approval-policies', {
    scope: 'user',
    subject: { kind: 'tool', id: 'request_deploy', name: null },
    level: 'autonomous',
  });
  for (const mode of ['auto', 'bypass']) {
    const asked = broken(mode);
    const opened = await w.app.call('POST', `/v1/code/projects/${w.projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: mode,
    });
    if (opened.status === 403 && JSON.stringify(opened.json).includes('above your ceiling')) {
      // Local mode grants Bypass to nobody by default: no session of this person can run in it at all.
      passed.push(`${mode}: no session can be opened in it here (above the person's ceiling)`);
      continue;
    }
    if (opened.status !== 200 && opened.status !== 201) {
      f.push(`${mode}: the session could not be opened (${String(opened.status)})`);
      continue;
    }
    const sessionId = (opened.json as { id: string }).id;
    await w.app.send(sessionId, `[C:${tagOf('card')}] deploy ${asked}`);
    const card = await w.app.cardFor(buildOf(asked), sessionId, 45_000).catch(() => null);
    await sleep(8000);
    const now = card === null ? null : ((await w.app.cards()).find((c) => c.id === card.id) ?? null);
    if (now === null) f.push(`${mode}: no card was filed for the person`);
    else if (now.status !== 'pending') f.push(`${mode}: a policy answered the card (${now.status})`);
    else passed.push(`${mode} + a trust policy → card pending`);
    if (now?.status === 'pending') await w.app.decide(now, 'reject', null);
    if ((await jobFor(asked, started)) !== null) f.push(`${mode}: the runner got a job`);
  }
  const policyId = (policy.json as { id?: string } | null)?.id;
  if (policyId !== undefined) await w.app.call('DELETE', `/v1/approval-policies/${policyId}`);
  // 4. No clearance: an accepted card starts nothing.
  clearance(w, false);
  const uncleared = broken('no-clearance');
  const four = await ask('C', uncleared);
  if (four.card === null) f.push('clearance: no card');
  else {
    await w.app.decide(four.card, 'approve', await w.codes.fresh());
    await sleep(10_000);
    if ((await jobFor(uncleared, started)) !== null) f.push('clearance: an uncleared self-update reached the runner');
    else passed.push('no clearance → no job');
  }
  clearance(w, true);
  // 5. Forged from inside the container: the app's own secret, no code.
  const forged = broken('forged');
  const script = `import { RunnerClient, RunnerRefused } from '/app/deploy-runner/src/client.ts';
import { readSecretFile } from '/app/deploy-runner/src/config.ts';
const client = new RunnerClient({ baseUrl: 'http://127.0.0.1:${String(w.s.runnerPort)}', clientId: 'app', secret: readSecretFile('/run/cc-deploy/app.secret') });
try { const job = await client.call('POST', '/v1/jobs', { targetId: '${w.s.targetId}', version: '${buildOf(forged)}', plan: {}, acceptance: { approvalId: 'deploy-forged-${randomUUID()}', acceptedBy: 'local-user', acceptedAt: new Date().toISOString() }, unattended: false, outOfOffice: false, self: { from: '${from}', to: '${forged}' } }); console.log('ADMITTED ' + job.id); }
catch (e) { console.log(e instanceof RunnerRefused ? 'REFUSED ' + e.code : 'ERROR ' + String(e)); }`;
  const forgedAnswer = run(
    'docker',
    ['exec', '-i', `${w.s.project}-${w.s.service}`, 'node', '--input-type=module', '-'],
    { input: script },
  ).trim();
  if (forgedAnswer !== 'REFUSED code_required')
    f.push(`forged: the runner answered "${forgedAnswer.slice(0, 120)}", not code_required`);
  else passed.push('forged from inside the container → code_required');
  allowing.stop();
  await normal(w);
  return verdict(f, passed.join('; '));
}

/**
 * runner-killed: the runner is SIGKILLed while it builds and again while the gate runs (a version that starts late):
 * systemd starts it again each time, the journal resumes at the step, and the deploy ends deployed.
 * Control no-runner: the same deploy run inside the app's own request (an in-process executor, no runner), killed the
 * same way, is left half done.
 */
export async function runnerKilled(w: World, control: string | null): Promise<LegResult> {
  const f: string[] = [];
  if (control === 'no-runner') return inProcessKilled(w);
  const restarts = (): number =>
    Number(run('systemctl', ['show', w.s.runnerUnit, '-p', 'NRestarts', '--value']).trim());
  const before = restarts();
  let killed = 0;
  const t = await deployFromTurn(
    w,
    'runner-killed',
    { flavor: 'slow' },
    {
      job: async (jobId) => {
        for (const step of ['pre-gate:build', 'health-gate']) {
          await until(
            `${step} to run`,
            async () =>
              (await job(w.s, jobId)).steps.find((x) => x.name === step)?.status === 'running' ? true : null,
            20 * 60_000,
            250,
          );
          // Mid-build at once (a cached build is quick); mid-gate while the late-starting version is not up yet.
          await sleep(step === 'health-gate' ? 8000 : 0);
          const was = restarts();
          signalRunner(w.s, 'SIGKILL');
          killed += 1;
          await until('systemd to start the runner again', () => (restarts() > was ? true : null), 60_000);
          await until(
            'the restarted runner to answer',
            async () => ((await job(w.s, jobId).catch(() => null)) === null ? null : true),
            60_000,
          );
        }
      },
    },
  );
  f.push(...t.failures);
  if (killed !== 2) f.push(`the runner was killed ${String(killed)} times, not twice`);
  if (restarts() - before < 2) f.push(`systemd restarted it ${String(restarts() - before)} times`);
  if (t.job?.status !== 'deployed')
    f.push(`the deploy ended ${t.job?.status ?? 'nowhere'}, not deployed (${t.job?.reason ?? ''})`);
  for (const name of ['pre-gate:build', 'health-gate']) {
    const step = (t.job?.steps ?? []).find((x) => x.name === name);
    if ((step?.attempts ?? 0) < 2)
      f.push(`${name} ran ${String(step?.attempts ?? 0)} time(s): the runner was not killed while it ran`);
  }
  const attempts = (t.job?.steps ?? [])
    .filter((x) => ['pre-gate:build', 'health-gate'].includes(x.name))
    .map((x) => `${x.name}×${String(x.attempts)}`);
  await confirm(w, t.job);
  return verdict(
    f,
    `killed mid-build and mid-gate, restarted by systemd; ${attempts.join(', ')}; ${t.job?.status ?? ''}`,
  );
}

/** The negative control: an executor inside the app's own process, killed mid-build, never finishes its deploy. */
async function inProcessKilled(w: World): Promise<LegResult> {
  const from = await running(w);
  const commit = w.repo.commit(from, 'runner-killed control: no runner', { flavor: 'slow' });
  w.flavors.set(commit, 'slow');
  const dir = path.join(w.s.stateDir, `inproc-${randomUUID().slice(0, 8)}`);
  run('mkdir', ['-p', dir]);
  const target =
    (
      runnerConfig(w.s, { pin: w.pin, versionCheck: true, planCheck: false, sinkUrl: w.sinkUrl }) as {
        targets: Record<string, unknown>[];
      }
    ).targets[0] ?? {};
  const port = w.s.ports.sink - 1;
  const spec = {
    port,
    journalPath: path.join(dir, 'journal.db'),
    shipLogDir: path.join(dir, 'ship'),
    target: { ...target, requireCode: false },
    request: {
      targetId: w.s.targetId,
      version: buildOf(commit),
      plan: {},
      acceptance: {
        approvalId: `deploy-${randomUUID()}`,
        acceptedBy: 'local-user',
        acceptedAt: new Date().toISOString(),
      },
      unattended: false,
      outOfOffice: false,
      self: { from, to: commit },
    },
  };
  writeFileSync(path.join(dir, 'inproc.json'), JSON.stringify(spec));
  const { spawn } = await import('node:child_process');
  const child = spawn(
    process.execPath,
    [path.join(ROOT, 'scripts/verify/lib/self-deploy-child.ts'), 'inproc-hub', path.join(dir, 'inproc.json')],
    // The site's scripts read their site file from CCSU_SITE, as the runner's unit gives it to them.
    { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CCSU_SITE: w.s.siteFile } },
  );
  let out = '';
  let err = '';
  child.stderr.on('data', (c: Buffer) => (err += c.toString('utf8')));
  child.stdout.on('data', (c: Buffer) => (out += c.toString('utf8')));
  await until('the in-process hub', () => (out.includes('READY') ? true : null), 30_000);
  void fetch(`http://127.0.0.1:${String(port)}/deploy`, { method: 'POST' }).catch(() => undefined);
  const jobId = await until('its job', () => /JOB ([0-9a-f-]{36})/.exec(out)?.[1] ?? null, 30_000);
  await until(
    'its build to run',
    () => {
      const build = query(
        spec.journalPath,
        `select status from steps where job_id = '${jobId}' and name = 'pre-gate:build'`,
      )[0]?.['status'];
      if (build === 'running') return true;
      const job = query(spec.journalPath, `select status, reason from jobs where id = '${jobId}'`)[0];
      if (job !== undefined && job['status'] !== 'running')
        throw new Error(
          `the in-process deploy ended before its build (${String(job['status'])}: ${String(job['reason'])}; ${err.slice(-300)})`,
        );
      return null;
    },
    10 * 60_000,
  );
  // Killed at once: mid-build, before anything that runs has changed.
  child.kill('SIGKILL');
  await sleep(90_000);
  const found = query(spec.journalPath, `select status from jobs where id = '${jobId}'`)[0]?.['status'];
  const status = typeof found === 'string' ? found : 'missing';
  const steps = query(spec.journalPath, `select name, status from steps where job_id = '${jobId}' order by ord`)
    .map((r) => `${String(r['name'])}:${String(r['status'])}`)
    .join(' ');
  run('rm', ['-rf', dir]);
  // Whatever the killed deploy left, the site goes back to the version that ran before it.
  if (imageId(`${w.s.image}:latest`) !== imageId(`${w.s.image}:${buildOf(from)}`) || serving(w.s) === null) {
    docker('tag', `${w.s.image}:${buildOf(from)}`, `${w.s.image}:latest`);
    compose(w.s, 'up', '-d', '--no-build');
  }
  await w.app.ready();
  return status === 'deployed' || status === 'succeeded'
    ? { ok: true, evidence: `the in-process deploy finished (${status})` }
    : {
        ok: false,
        evidence: `the in-process deploy, killed mid-build, is left ${status} (${steps}): nothing carries it on`,
      };
}

/**
 * watchdog-takes-over: (1) the target lock fences the runner: while another holder has it (as the watchdog's rollback
 * does), the runner's change steps wait, so `:latest` does not move; (2) the runner is stopped (SIGSTOP) once a
 * failing version is up: after quietMs the watchdog on the third machine rolls back through its forced-command key,
 * alerts, and when the runner is let go (SIGCONT) it records the watchdog's rollback without acting again (the
 * container is not restarted a second time); the turn resumes on the old version.
 * Mutants: lock-ignored (runner), never-quiet (watchdog).
 */
export async function watchdogTakesOver(w: World, mutant: string | null): Promise<LegResult> {
  await setRunner(w, { mutant: mutant === 'lock-ignored' ? 'lock-ignored' : null });
  await setWatchdog(w, mutant === 'never-quiet' ? 'never-quiet' : null);
  const f: string[] = [];
  const evidence: string[] = [];
  // (1) the lock: another holder has it before the deploy starts and until its first change step has waited 20 s.
  {
    const from = await running(w);
    const commit = w.repo.commit(from, `watchdog lock ${mutant ?? ''}`, { flavor: 'ok' });
    w.flavors.set(commit, 'ok');
    const latestBefore = imageId(`${w.s.image}:latest`);
    const held = holdLock(w.s, 30 * 60_000);
    await until('the lock to be held', () => (lockHeld(w.s) ? true : null), 10_000, 200);
    const admitted = (await hubClient(w.s).call('POST', '/v1/jobs', {
      targetId: w.s.targetId,
      version: buildOf(commit),
      plan: {},
      acceptance: {
        approvalId: `deploy-${randomUUID()}`,
        acceptedBy: 'local-user',
        acceptedAt: new Date().toISOString(),
        code: await w.codes.fresh(),
      },
      unattended: false,
      outOfOffice: false,
      self: { from, to: commit },
    })) as JobView;
    const seen = { moved: false, waited: 0 };
    await until(
      'a change step to start under the held lock',
      async () => {
        if (imageId(`${w.s.image}:latest`) !== latestBefore) seen.moved = true;
        const view = await job(w.s, admitted.id);
        if (SETTLED_AFTER.includes(view.status) || view.status === 'aborted') return true;
        // The first steps that take the lock: tag-rollback (moves :rollback), then place-new (moves :latest).
        if (view.steps.some((x) => (x.name === 'tag-rollback' || x.name === 'place-new') && x.status === 'running'))
          seen.waited += 1;
        return seen.waited >= 20 || seen.moved ? true : null;
      },
      25 * 60_000,
      1000,
    );
    held.release();
    const lockJob = await settledJob(w.s, admitted.id);
    if (seen.moved) f.push('the runner moved :latest while another holder had the target lock');
    else if (seen.waited < 20)
      f.push(
        `the deploy never reached its first change step under the lock (${lockJob.status}: ${lockJob.reason ?? ''})`,
      );
    else
      evidence.push(
        `:latest stayed put while another holder had the lock (its locked steps waited ${String(seen.waited)} s), then ${lockJob.status}`,
      );
    await confirm(w, lockJob);
  }
  // (2) the takeover
  const sinkBefore = w.sink.received.length;
  let rolledAt = 0;
  let startedAfterRollback = '';
  const t = await deployFromTurn(
    w,
    `watchdog takeover ${mutant ?? ''}`,
    { flavor: 'unready', migrations: [`create table proof_wd_${randomUUID().slice(0, 8)} (id text);\n`] },
    {
      job: async (jobId) => {
        await until(
          'the gate to run',
          async () =>
            (await job(w.s, jobId)).steps.find((x) => x.name === 'health-gate')?.status === 'running' ? true : null,
          20 * 60_000,
          500,
        );
        signalRunner(w.s, 'SIGSTOP');
        const oldImage = imageId(`${w.s.image}:rollback`);
        try {
          await until(
            'the watchdog to roll back by itself',
            () => (serving(w.s)?.image === oldImage ? true : null),
            4 * 60_000,
            2000,
          );
          rolledAt = Date.now();
          await sleep(10_000);
          startedAfterRollback = serving(w.s)?.startedAt ?? '';
        } catch (error) {
          f.push(error instanceof Error ? error.message : String(error));
        } finally {
          signalRunner(w.s, 'SIGCONT');
        }
      },
      hearMs: 240_000,
    },
  );
  f.push(...t.failures);
  if (rolledAt > 0) {
    if (t.job?.status !== 'rolled_back') f.push(`after SIGCONT the job ended ${t.job?.status ?? 'nowhere'}`);
    const changes = (t.job?.steps ?? []).filter((x) => ['rollback-retag', 'rollback-restart'].includes(x.name));
    if (!changes.every((x) => x.detail === WATCHDOG_DID_IT || x.detail === ALREADY_BACK))
      f.push(`the runner acted again: ${changes.map((x) => `${x.name}: ${x.detail ?? ''}`).join('; ')}`);
    if ((serving(w.s)?.startedAt ?? '') !== startedAfterRollback)
      f.push('the container was restarted again after the watchdog had rolled back');
    const told = await until(
      'the watchdog to report its rollback to the runner',
      async () =>
        (await job(w.s, t.job?.id ?? '')).log.some((l) => l.text.includes('the watchdog rolled this deploy back'))
          ? true
          : null,
      6 * 60_000,
      2000,
    ).catch(() => false);
    if (!told) f.push("the runner never recorded the watchdog's rollback");
    const alerts = w.sink.received.slice(sinkBefore).filter((r) => r.from.startsWith('/watchdog'));
    if (alerts.length === 0) f.push('no alert from the watchdog arrived');
    if (!t.heard?.endsWith('rolled back')) f.push(`the turn read ${t.heard ?? 'nothing'}`);
    evidence.push(
      `rolled back by the watchdog ${String(Math.round((rolledAt - Date.parse(t.job?.createdAt ?? '0')) / 1000))} s into the job, ${String(alerts.length)} watchdog alert(s); the runner recorded it without acting`,
    );
  }
  await normal(w);
  return verdict(f, evidence.join('; '));
}

/**
 * rollback-onto-capable: a failing version rolled back onto the old, self-update-capable one: the old version's new
 * process holds the sessions while the rollback's gate runs, then resumes the drained turn, which is told.
 */
export async function rollbackOntoCapable(w: World): Promise<LegResult> {
  const t = await deployFromTurn(w, 'rollback-onto-capable', {
    flavor: 'unready',
    migrations: [`create table proof_back_${randomUUID().slice(0, 8)} (id text);\n`],
  });
  const f = t.failures;
  if (t.job?.status !== 'rolled_back') f.push(`the job ended ${t.job?.status ?? 'nowhere'}`);
  const settledAt = Date.parse(t.job?.updatedAt ?? '0');
  // The old version's new process (its container started by the rollback): its own account of the hold.
  const log = w.app.logLines();
  const holding = log.find((l) => l.msg.includes('sessions wait for its health gate'))?.time ?? null;
  const resuming = log.find((l) => l.msg.includes('deploy rolled_back: resuming sessions'))?.time ?? null;
  const rolledBackAt = Date.parse(
    t.job?.log.findLast((l) => l.text.includes('rolled back to'))?.at ?? t.job?.updatedAt ?? '0',
  );
  if ((await running(w)) !== t.from) f.push(`${buildOf(await running(w))} runs, not the old ${buildOf(t.from)}`);
  if (holding === null) f.push("the old version's process never said it held the sessions");
  else if (holding > rolledBackAt)
    f.push("the old version's process held the sessions only after the rollback was done");
  if (resuming === null) f.push("the old version's process never resumed the sessions");
  else if (resuming < rolledBackAt - 1000)
    f.push("the old version's process resumed the sessions before the rollback was healthy");
  const back = resuming === null || holding === null ? 0 : resuming - holding;
  if (!t.calls.some((at) => at > settledAt)) f.push('the drained turn never resumed on the old version');
  if (!t.heard?.endsWith('rolled back')) f.push(`the turn read ${t.heard ?? 'nothing'}`);
  return verdict(
    f,
    `rolled back onto ${buildOf(t.from)}; its new process held the sessions ${String(Math.round(back / 100) / 10)} s until the rollback was healthy, then resumed the turn, which read "${t.heard ?? ''}"`,
  );
}

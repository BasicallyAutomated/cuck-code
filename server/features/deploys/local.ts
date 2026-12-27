/**
 * The deploy desk in local mode (L.9; A3.20, D.5; DESIGN § "keeps running when AutoHUB doesn't" › 2): the same
 * desk, protocol and detached runner as the old hosted build (./wiring.ts), with three differences.
 *
 *  - **The targets are app settings** (`deploys.json` beside the app's database, 0600; `GET/PUT /v1/deploys/settings`,
 *    ./module.ts): the runner's URL, its client id and the file holding that client's secret (the runner's own 0600
 *    secret file, never the secret inline), and the targets of that runner this app may ask for, by id and name.
 *  - **The asker is the local person** (./access.ts › localDeployRules): CUCK_DEPLOY_ASKERS is not read.
 *  - **The card is an approval card** (../approvals): the person answers it on the Approvals page or the card in the
 *    turn. Only a decision a PERSON made opens the way (never a trust policy or an "always" grant), and it is claimed
 *    with the approval's execute-once token, so one card hands one deploy over, once. A declined card and an unknown
 *    target start nothing: a card the person accepts is still the only way into the runner. The card lives on after
 *    the turn that asked (2026-11-30: an accept works whenever the person gets to it) until it is decided, its
 *    approval expires, the app closes or the settings it was filed under are replaced; the last three take it off the
 *    Approvals page (or the expiry closes it), so no button is left live that would start nothing.
 *
 * Sessions reach it through `deploysOf(services)`: the in-process engine attaches a session port (which run is open,
 * and where a notice goes) and offers `toolset` to its turns. Until it does, no run is open, so every request is
 * refused and notices wait for the port. A local target never pauses the sessions (coupling `target`); the drain and
 * resume for the app's own update (A3.22) is ./engine-gate.ts.
 *
 * **This app's own deployment (D.7)** is the settings' optional `self` block: a runner target, the canonical repo as
 * the app sees it and its branch, the self-update proof's result file (./self-clearance.ts: refused until it
 * clears), and whether the runner asks for the person's authenticator code. Its card is computed from the code
 * (./self-plan-rules.ts, ./self-card.ts), only a person answers it (../approvals › PERSON_ONLY_TOOLS), and its
 * sessions are held through ./local-gate.ts: from the restart on, until the runner's health gate has passed.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readSecretFile } from '../../../deploy-runner/src/config.ts';
import type { ToolSet } from '@cuckcode/agent-runtime/tools';
import type { DeployAccess } from '@cuckcode/agent-runtime/tools';
import type { ApprovalDecision } from '../../../src/api/contract/index.ts';
import { isServerAdminId } from '../../core/auth/person.ts';
import { databaseTarget } from '../../core/config.ts';
import type { AppServices } from '../../core/module.ts';
import { localPrincipal, LOCAL_USER_ID } from '../auth/local.ts';
import { approvalsDb } from '../approvals/repo.ts';
import {
  cancelApproval,
  claimExecution,
  completeExecution,
  createApproval,
  getApproval,
  takePersonDecision,
  viewerOf,
} from '../approvals/service.ts';
import { localDeployRules } from './access.ts';
import type { CardAnswer, DeployCard } from './desk.ts';
import { localSessionGate } from './local-gate.ts';
import { deployNotes, type DeployNotes } from './notes.ts';
import { damagedRecord, type SelfDeployStatus } from './protocol.ts';
import { codeOf, selfDeployFields, selfDeployPreview } from './self-card.ts';
import { fileClearance } from './self-clearance.ts';
import { execGit } from './self-plan-git.ts';
import { fileStore, type SelfDeployRecord } from './state.ts';
import { deriveSelfPlan, type GitPort } from './self-plan-rules.ts';
import { wireSelfDeploy, type DeployWiringMutant, type SelfDeployWiring } from './wiring.ts';
import { localClock } from '../../core/time-zone.ts';
import { personTimeZone } from '../settings/module.ts';

const TARGET_ID = /^[a-z][a-z0-9-]{1,39}$/;
const URL_PATTERN = /^https?:\/\/\S+$/;
const POLL_MS = 250;

export interface LocalRunnerSettings {
  readonly url: string;
  readonly clientId: string;
  /** The runner client's secret file (0600), as the runner's own config names it. */
  readonly secretFile: string;
}

/** This app's own deployment (D.7): a target of the same runner, updated from the canonical repo's branch. */
export interface LocalSelfSettings {
  readonly targetId: string;
  readonly name: string;
  /** The canonical repo as this app sees it (an absolute path) and the branch every deployable commit is on. */
  readonly repo: string;
  readonly branch: string;
  /** The self-update proof's result file (./self-clearance.ts); null: none installed, every self deploy refused. */
  readonly clearanceFile: string | null;
  /** The runner asks for the person's authenticator code on this target (the card then has the field). */
  readonly requireCode: boolean;
  /** What the card says about where the build runs (data), or null. */
  readonly buildHost: string | null;
  readonly buildCaps: string | null;
}

export interface LocalDeploySettings {
  readonly runner: LocalRunnerSettings | null;
  readonly targets: readonly { readonly id: string; readonly name: string }[];
  readonly self: LocalSelfSettings | null;
}

export const NO_DEPLOYS: LocalDeploySettings = { runner: null, targets: [], self: null };

const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$/;
const optionalText = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : null;

function parseSelf(raw: unknown, targetIds: ReadonlySet<string>): LocalSelfSettings | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object') throw new DeploySettingsError('self: an object or null');
  const r = raw as Record<string, unknown>;
  const targetId = typeof r['targetId'] === 'string' ? r['targetId'] : '';
  if (!TARGET_ID.test(targetId)) throw new DeploySettingsError('self.targetId: a runner target id');
  if (targetIds.has(targetId)) throw new DeploySettingsError('self.targetId: also listed in targets');
  const repo = typeof r['repo'] === 'string' ? r['repo'] : '';
  if (!repo.startsWith('/') || repo.length > 1024)
    throw new DeploySettingsError('self.repo: an absolute path to the canonical repo');
  const branch = typeof r['branch'] === 'string' && r['branch'] !== '' ? r['branch'] : 'main';
  if (!BRANCH.test(branch)) throw new DeploySettingsError('self.branch: a branch name');
  const clearanceFile = r['clearanceFile'] ?? null;
  if (clearanceFile !== null && (typeof clearanceFile !== 'string' || !clearanceFile.startsWith('/')))
    throw new DeploySettingsError('self.clearanceFile: an absolute path, or null');
  const requireCode = r['requireCode'] ?? true;
  if (typeof requireCode !== 'boolean') throw new DeploySettingsError('self.requireCode: true or false');
  return {
    targetId,
    name: optionalText(r['name'], 200) ?? targetId,
    repo,
    branch,
    clearanceFile,
    requireCode,
    buildHost: optionalText(r['buildHost'], 200),
    buildCaps: optionalText(r['buildCaps'], 200),
  };
}

/** The settings' `self` repo is a git repository holding its branch (checked before a PUT is kept). */
export async function checkSelfRepo(self: LocalSelfSettings, git: GitPort = execGit()): Promise<void> {
  const answer = await git.git([
    '-c',
    `safe.directory=${self.repo}`,
    '-C',
    self.repo,
    'rev-parse',
    '--verify',
    '--quiet',
    `refs/heads/${self.branch}^{commit}`,
  ]);
  if (!answer.ok) throw new DeploySettingsError(`self.repo: not a git repository with a branch ${self.branch}`);
}

export class DeploySettingsError extends Error {
  override readonly name = 'DeploySettingsError';
}

/** The settings as given (a PUT body, or the file), checked; throws `DeploySettingsError` naming what is wrong. */
export function parseDeploySettings(value: unknown): LocalDeploySettings {
  if (typeof value !== 'object' || value === null) throw new DeploySettingsError('the settings must be an object');
  const record = value as Record<string, unknown>;
  const rawRunner = record['runner'] ?? null;
  let runner: LocalRunnerSettings | null = null;
  if (rawRunner !== null) {
    if (typeof rawRunner !== 'object') throw new DeploySettingsError('runner: an object or null');
    const r = rawRunner as Record<string, unknown>;
    const url = typeof r['url'] === 'string' ? r['url'] : '';
    if (!URL_PATTERN.test(url) || url.length > 1024) throw new DeploySettingsError('runner.url: an http(s) URL');
    const clientId = typeof r['clientId'] === 'string' && r['clientId'] !== '' ? r['clientId'] : 'hub';
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(clientId)) throw new DeploySettingsError('runner.clientId: a client id');
    const secretFile = typeof r['secretFile'] === 'string' ? r['secretFile'] : '';
    if (!secretFile.startsWith('/') || secretFile.length > 1024)
      throw new DeploySettingsError('runner.secretFile: an absolute path to the client secret (0600)');
    runner = { url, clientId, secretFile };
  }
  const rawTargets = record['targets'] ?? [];
  if (!Array.isArray(rawTargets) || rawTargets.length > 32) throw new DeploySettingsError('targets: up to 32');
  const targets = rawTargets.map((raw: unknown, index) => {
    const t = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const id = typeof t['id'] === 'string' ? t['id'] : '';
    if (!TARGET_ID.test(id)) throw new DeploySettingsError(`targets[${String(index)}].id: a runner target id`);
    const name = typeof t['name'] === 'string' && t['name'].trim() !== '' ? t['name'].trim().slice(0, 200) : id;
    return { id, name };
  });
  if (new Set(targets.map((t) => t.id)).size !== targets.length) throw new DeploySettingsError('targets: an id twice');
  const self = parseSelf(record['self'], new Set(targets.map((t) => t.id)));
  if ((targets.length > 0 || self !== null) && runner === null) throw new DeploySettingsError('targets need a runner');
  return { runner, targets, self };
}

export interface DeploySettingsStore {
  load(): LocalDeploySettings;
  save(settings: LocalDeploySettings): void;
}

export function fileDeploySettings(file: string): DeploySettingsStore {
  return {
    load() {
      if (!existsSync(file)) return NO_DEPLOYS;
      // A damaged file is refused, never guessed at: no deploy tools until a person fixes it.
      return parseDeploySettings(JSON.parse(readFileSync(file, 'utf8')) as unknown);
    },
    save(settings) {
      mkdirSync(dirname(file), { recursive: true });
      const temporary = `${file}.${String(process.pid)}.tmp`;
      writeFileSync(temporary, JSON.stringify(settings), { mode: 0o600 });
      renameSync(temporary, file);
    },
  };
}

export function memoryDeploySettings(initial: LocalDeploySettings = NO_DEPLOYS): DeploySettingsStore {
  let current = initial;
  return {
    load: () => current,
    save(settings) {
      current = settings;
    },
  };
}

/** What the in-process engine gives the desk: which run of a session is open, and where its notices go. */
export interface DeploySessionPort {
  runOf(sessionId: string): string | null;
  notice(sessionId: string, text: string): Promise<void>;
}

/** The handle sessions use (`deploysOf`). */
export interface LocalDeploys {
  /** The agent's `deploys` tools over the desk, or null when no runner is set (no deploy tools then). */
  toolset(): ToolSet | null;
  /** The desk's agent side (null with no runner). */
  access(): DeployAccess | null;
  /** The in-process engine attaches its sessions; answers the detach. Notices that waited are posted now. */
  attach(port: DeploySessionPort): () => void;
  settings(): LocalDeploySettings;
  /** Replaces the settings (refused while a deploy is open). */
  update(settings: LocalDeploySettings): Promise<LocalDeploySettings>;
  status(): SelfDeployStatus | null;
  /** The runner as incidents read it (../incidents/module.ts › linkOf), or null. */
  runner(): { readonly url: string; readonly clientId: string; readonly secret: string } | null;
  /** Every card decision so far, settled (the proof waits on this). */
  idle(): Promise<void>;
  card(approvalId: string): DeployCard | null;
  /** Whether the sessions are held (D.7: an update of this app is between its restart and its health gate). */
  sessionsHeld(): boolean;
  /** Runs `start` once the sessions may run (the sessions module's start: the turns a drain left open). */
  whenSessionsRun(start: () => Promise<unknown>): void;
  /** A person lets the sessions go on after an update that needed one (its rollback did not finish). */
  release(actor: string): Promise<boolean>;
  /** What the deploys told each session, kept until its model has read it (./notes.ts). */
  notes(): DeployNotes;
  /** The app is closing: cards still waiting for the person start nothing. */
  close(): Promise<void>;
}

/** A verifier's mutant (never set by the app): ./wiring.ts › DEPLOY_WIRING_MUTANTS. */
export type LocalDeployMutant = DeployWiringMutant;

/** The proof's seam (verify-local-desk's launcher sets it before the app starts; nothing in the app does). */
export const localDeploySeams: { mutant: LocalDeployMutant | undefined } = { mutant: undefined };

export interface LocalDeployOptions {
  readonly store?: DeploySettingsStore;
  readonly stateDir?: string;
  readonly pollMs?: number;
  readonly mutant?: LocalDeployMutant;
}

/**
 * Whether a card's decision was made by a person who is one of this app's admins (accounts phase 2b: any admin, the
 * first person among them; ../../core/auth/person.ts › `isServerAdminId`), never a policy, a grant or the clock.
 */
export async function decidedByAdmin(
  services: Pick<AppServices, 'db'>,
  decision: ApprovalDecision | null | undefined,
): Promise<boolean> {
  const by = decision?.decidedBy;
  return by?.kind === 'user' && by.id !== null && (await isServerAdminId(services.db, by.id));
}

/**
 * The deploy card as an approval card an admin answers; true only for a person's accept, claimed once. It waits
 * on the card's own life, never the turn that filed it: until the approval is decided or expires (its `expiresAt`,
 * the approvals' own sweep), or the card is withdrawn (`lifeOf`, bound when the card is filed: the app closing, or the
 * settings and wiring it was filed under replaced).
 */
function approvalCard(
  services: AppServices,
  pollMs: number,
  lifeOf: () => () => boolean,
  self: () => LocalSelfSettings | null,
  before: Promise<unknown>,
) {
  return async (card: DeployCard): Promise<CardAnswer> => {
    const closed = lifeOf();
    // Also gone when its own session took it back, or filed a newer request for the same target (./desk.ts).
    const withdrawn = (): boolean => closed() || card.state === 'withdrawn' || card.state === 'superseded';
    await before;
    const db = approvalsDb(services.db);
    const viewer = viewerOf(await localPrincipal(services.db, services.now()));
    const own = card.self === null ? null : self();
    const askCode = own?.requireCode === true;
    const args = {
      targetId: card.targetId,
      version: card.version,
      plan: card.plan,
      why: card.why,
      ...(card.self === null
        ? {}
        : {
            from: card.self.from,
            to: card.self.to,
            commit: card.self.toCommit.slice(0, 8),
            commits: card.self.commitCount,
            migrations: card.self.migrations.map((m) => `${m.module}/${m.file}`),
          }),
      ...(askCode ? { code: '' } : {}),
    };
    const fields = selfDeployFields(askCode);
    const created = await createApproval(
      db,
      services,
      viewer,
      {
        tool: 'request_deploy',
        title:
          card.self === null || own === null
            ? `Deploy ${card.version} to ${card.targetId}`
            : `Update ${own.name}: ${card.self.from} → ${card.self.to} (commit ${card.self.toCommit.slice(0, 8)})`,
        reason: card.why,
        args,
        preview:
          card.self === null || own === null
            ? {
                kind: 'deploy',
                data: { targetId: card.targetId, version: card.version, reversible: card.reversible, why: card.why },
              }
            : { kind: 'self_deploy', data: selfDeployPreview(card, card.self, own) },
        ...(fields === undefined ? {} : { fields }),
        // High: no built-in policy runs it unasked, and no "always" scope is offered.
        risk: card.reversible ? 'high' : 'critical',
        source: 'agent',
        requester: { kind: 'agent', id: `session:${card.sessionId}`, name: 'Your agent', ownerId: LOCAL_USER_ID },
        actions: [
          { id: 'approve', effect: 'approve', label: card.self === null ? 'Deploy' : 'Update' },
          { id: 'reject', effect: 'reject', label: 'Decline' },
        ],
        // `personOnly`: only the person's own press decides it (../approvals/service.ts › personOnlyCard).
        meta: { sessionId: card.sessionId, deployCard: card.approvalId, personOnly: true },
      },
      '127.0.0.1',
    );
    for (;;) {
      // The app is closing, or the settings this card was filed under were replaced: the card starts nothing (the
      // person can ask again), and it is taken off the Approvals page, so no live Update button is left that would
      // start nothing. The turn that asked ending is NOT one of these: the person's accept still works then.
      if (withdrawn()) {
        await cancelApproval(db, services, viewer, created.approval.id, '127.0.0.1').catch(() => undefined);
        takePersonDecision(created.approval.id);
        return false;
      }
      const approval = await getApproval(db, viewer, created.approval.id);
      if (approval.status !== 'pending') {
        const person = await decidedByAdmin(services, approval.decision);
        // The person's own press, made in this process (../approvals › takePersonDecision): a decision without it
        // (a script holding the launch token, or one stored before a restart) starts nothing.
        const pressed = takePersonDecision(approval.id);
        if (approval.status !== 'approved' || approval.decision?.effect !== 'approve' || !person) return false;
        if (pressed === undefined) {
          services.log.warn(
            { approvalId: approval.id },
            'deploys: an accept without the person’s press started nothing',
          );
          return false;
        }
        // Execute once: a card claimed before (another process, a replay) hands nothing over.
        try {
          await claimExecution(
            db,
            services,
            viewer,
            approval.id,
            {
              executionToken: created.executionToken,
              argsHash: approval.decision.approvedArgsHash ?? approval.argsHash,
            },
            '127.0.0.1',
          );
          await completeExecution(
            db,
            services,
            viewer,
            approval.id,
            { executionToken: created.executionToken, status: 'done', result: 'handed to the deploy desk' },
            '127.0.0.1',
          );
        } catch (error) {
          services.log.warn({ err: error }, 'deploys: an accepted card could not be claimed; nothing was started');
          return false;
        }
        // The typed code went from the press to here in memory only; it was never stored with the approval.
        return askCode ? { accepted: true, code: codeOf({ code: pressed.code }) } : true;
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  };
}

/** Deploy cards still pending from an earlier process: nothing would act on them now, so they are cancelled. */
async function cancelLeftoverCards(services: AppServices): Promise<void> {
  const db = approvalsDb(services.db);
  const rows = await db
    .selectFrom('approval_requests')
    .select('id')
    .where('tool', '=', 'request_deploy')
    .where('status', '=', 'pending')
    .execute();
  if (rows.length === 0) return;
  const viewer = viewerOf(await localPrincipal(services.db, services.now()));
  for (const row of rows) await cancelApproval(db, services, viewer, row.id, '127.0.0.1').catch(() => undefined);
  services.log.info({ count: rows.length }, 'deploys: cancelled deploy cards a previous launch left pending');
}

/** A record that cannot be read is moved aside (never deleted: a person may want to read it). */
function setAside(file: string): void {
  if (existsSync(file)) renameSync(file, `${file}.set-aside-${String(Date.now())}`);
}

/** The settings file of a local app: beside its database (in memory for an in-memory database). */
export function deploySettingsStoreFor(services: Pick<AppServices, 'config'>): DeploySettingsStore {
  const target = databaseTarget(services.config);
  return !target.url.startsWith(':memory:')
    ? fileDeploySettings(join(dirname(target.url), 'deploys.json'))
    : memoryDeploySettings();
}

export function createLocalDeploys(services: AppServices, options: LocalDeployOptions = {}): LocalDeploys {
  const store = options.store ?? deploySettingsStoreFor(services);
  const stateDir = options.stateDir ?? dirOfState(services);
  const pollMs = options.pollMs ?? POLL_MS;
  const mutant = options.mutant ?? localDeploySeams.mutant;
  let settings = NO_DEPLOYS;
  try {
    settings = store.load();
  } catch (error) {
    services.log.warn({ err: error }, 'deploys: the deploy settings could not be read; no deploy tools');
  }
  let port: DeploySessionPort | null = null;
  const waiting: { sessionId: string; text: string }[] = [];
  const gate = localSessionGate((line) => {
    services.log.warn(line);
  });
  const notes = deployNotes(stateIsMemory(services) ? null : join(stateDir, 'deploy-notes.json'));
  const closing = new AbortController();
  /** Aborted (and replaced) when the settings are: every card filed before is withdrawn (`update`). */
  let filedUnder = new AbortController();
  const log = (line: string): void => {
    services.log.info(line);
  };
  const notice = async (sessionId: string, text: string): Promise<void> => {
    // The model reads it at its next step boundary, or at the start of the session's next turn (./notes.ts).
    notes.post(sessionId, text);
    if (port === null) {
      waiting.push({ sessionId, text });
      log(`deploys: a notice for session ${sessionId} waits for its session`);
      return;
    }
    await port.notice(sessionId, text);
  };
  // Cards a previous process filed are dead (the desk that would act on them went with it): taken off the page.
  const leftovers = cancelLeftoverCards(services).catch((error: unknown) => {
    services.log.warn({ err: error }, 'deploys: leftover deploy cards could not be cancelled');
  });
  const build = (): SelfDeployWiring | null => {
    const runner = settings.runner;
    if (runner === null) return null;
    const self = settings.self;
    let secret: string;
    try {
      secret = readSecretFile(runner.secretFile);
    } catch (error) {
      // The app still starts: no deploy tools until the secret file is readable again.
      services.log.warn({ err: error }, 'deploys: the runner secret file is unreadable; no deploy tools');
      return null;
    }
    const made = wireSelfDeploy({
      settings: {
        runner: { url: runner.url, clientId: runner.clientId, secret },
      },
      rules: localDeployRules(settings.targets, LOCAL_USER_ID, self),
      sessions: gate,
      stateDir,
      askerOf: () => ({ userId: LOCAL_USER_ID }),
      // Times in the note as the person reads them (their Settings › time zone), not the server's UTC.
      formatTime: async (at) => localClock(at, await personTimeZone(services.db, LOCAL_USER_ID)),
      runOf: (sessionId) => port?.runOf(sessionId) ?? null,
      // A card lives until the app closes, the settings it was filed under are replaced, or (a turn that kept the old
      // tools) the wiring it was filed on is no longer this app's.
      ask: approvalCard(
        services,
        pollMs,
        () => {
          const filed = filedUnder.signal;
          return () => closing.signal.aborted || filed.aborted || wiring !== made;
        },
        () => settings.self,
        leftovers,
      ),
      ...(self === null
        ? {}
        : {
            clearance: fileClearance(self.clearanceFile),
            selfPlan: (version: string) =>
              deriveSelfPlan(execGit(), {
                repo: self.repo,
                branch: self.branch,
                from: services.config.CUCK_BUILD_ID ?? null,
                to: version,
              }),
          }),
      notice,
      newId: randomUUID,
      log,
      pollMs: Math.max(pollMs, 200),
      ...(mutant === undefined ? {} : { mutant }),
    });
    return made;
  };
  const recordFile = join(stateDir, 'self-deploy.json');
  const records = fileStore(recordFile);
  /**
   * A deploy this process cannot follow (no runner wiring: its secret unreadable, or its settings refused by this
   * version) while the record on disk says one is open and holds the sessions. Never a reason to run them: they stay
   * held, the status says a person is needed, and `release` (or settings that wire the runner again) goes on.
   */
  let stranded: SelfDeployRecord | null = null;
  const openOnDisk = (): SelfDeployRecord | null => {
    try {
      const record = records.load();
      return record !== null && record.phase !== 'settled' && record.holds ? record : null;
    } catch (error) {
      return damagedRecord(error instanceof Error ? error.message : String(error));
    }
  };
  const startSessions = async (): Promise<void> => {
    if (wiring !== null) {
      stranded = null;
      await wiring.start();
      return;
    }
    const open = openOnDisk();
    if (open === null || mutant === 'strandedRuns') {
      stranded = null;
      await gate.resume();
      return;
    }
    const why =
      'this version cannot reach the deploy runner (its settings or its secret file), so the update cannot be followed';
    stranded = { ...open, outcome: 'needs_person', reason: open.reason ?? why };
    services.log.warn(`deploys: an open deploy of ${open.targetId} ${open.version}: ${why}; sessions stay held`);
    if (open.sessionId !== null && open.outcome !== 'needs_person')
      await notice(
        open.sessionId,
        `[deploy] needs a person: ${why}. Sessions stay paused until someone fixes the deploy settings or releases them.`,
      ).catch(() => undefined);
  };
  let wiring = build();
  // No runner and nothing open: the sessions run at once; else `recover()` decides (an open update holds them).
  void startSessions();
  return {
    toolset: () => wiring?.toolset ?? null,
    access: () => wiring?.desk.access ?? null,
    attach(next) {
      port = next;
      for (const held of waiting.splice(0)) void next.notice(held.sessionId, held.text);
      return () => {
        if (port === next) port = null;
      };
    },
    settings: () => settings,
    async update(next) {
      if (wiring?.protocol.status().open != null)
        throw new DeploySettingsError('a deploy is open: change the settings once it has settled');
      // The runner's secret file must be readable (0600) before the settings are kept, and the self repo a repo.
      if (next.runner !== null) readSecretFile(next.runner.secretFile);
      if (next.self !== null) await checkSelfRepo(next.self);
      // Cards filed under the old settings are withdrawn (their target, runner or plan may no longer be these), so
      // waiting for the desk to be idle never waits on a person who has not got to a card yet.
      filedUnder.abort();
      filedUnder = new AbortController();
      await wiring?.desk.idle();
      // A card accepted just before it was withdrawn may have handed a deploy over: the settings wait for it.
      if (wiring?.protocol.status().open != null)
        throw new DeploySettingsError('a deploy is open: change the settings once it has settled');
      store.save(next);
      settings = next;
      wiring = build();
      await startSessions();
      return settings;
    },
    status: () =>
      wiring?.protocol.status() ?? (stranded === null ? null : { open: stranded, sessionsPaused: gate.paused() }),
    runner() {
      const runner = settings.runner;
      if (runner === null) return null;
      try {
        return { url: runner.url, clientId: runner.clientId, secret: readSecretFile(runner.secretFile) };
      } catch {
        return null;
      }
    },
    idle: () => wiring?.desk.idle() ?? Promise.resolve(),
    card: (approvalId) => wiring?.desk.card(approvalId) ?? null,
    sessionsHeld: () => gate.paused(),
    whenSessionsRun: (start) => {
      gate.whenRunning(start);
    },
    async release(actor) {
      if (wiring !== null) {
        try {
          return await wiring.protocol.release(actor);
        } catch {
          // The record cannot be read: set aside (kept for a person to look at), and the sessions go on.
          setAside(recordFile);
          await gate.resume();
          return true;
        }
      }
      if (stranded === null) return false;
      const record = stranded;
      stranded = null;
      if (record.approvalId === '') setAside(recordFile);
      else records.save({ ...record, phase: 'settled', reason: `${record.reason ?? ''}; released by ${actor}` });
      await gate.resume();
      return true;
    },
    notes: () => notes,
    async close() {
      closing.abort();
      await wiring?.desk.idle();
    },
  };
}

const stateIsMemory = (services: Pick<AppServices, 'config'>): boolean =>
  databaseTarget(services.config).url.startsWith(':memory:');

/** Where the protocol's record goes: beside the app's database (its local disk). */
function dirOfState(services: Pick<AppServices, 'config'>): string {
  const target = databaseTarget(services.config);
  return !target.url.startsWith(':memory:') ? dirname(target.url) : services.config.PROJECTS_ROOT;
}

const instances = new WeakMap<AppServices, LocalDeploys>();

/** This app's deploy desk (local mode), made at the first ask. */
export function deploysOf(services: AppServices, options?: LocalDeployOptions): LocalDeploys {
  const kept = instances.get(services);
  if (kept !== undefined) return kept;
  const made = createLocalDeploys(services, options);
  instances.set(services, made);
  return made;
}

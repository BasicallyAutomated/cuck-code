/**
 * Claude Code's sessions, in this app (2026-11-20).
 *
 * WHAT IS READ: every transcript Claude Code writes under one of the person's Claude accounts' own config folders
 * (`<engines root>/<org>/<account>/config/projects/<folder>/<id>.jsonl`): the folder this app's engine runs use, and
 * the one `<command> claude` launches with on this machine (../accounts/claude-launch.ts › `claudeLaunchPlace`). The
 * person's own `~/.claude` is never read here.
 *
 *  - A file whose working folder is inside one of the person's projects' folders becomes a session of that project
 *    (`origin: terminal`), its turns read as they finish (./claude-transcript-parse.ts), and each finished turn asks the
 *    memory learner for a pass like any session's (its exclusion rules apply when the pass runs). The Claude Code
 *    session id is kept for it (`engine_claude_sessions`), so sending a message in it here resumes that very session
 *    on Claude Code ("Continue here").
 *  - A file one of this app's sessions ran (`origin: app`) is that session's: its turns are already saved by the relay
 *    (./on-claude-code.ts), so the file is marked read after each engine turn (`consumeClaudeTranscript`), and only what
 *    a terminal adds later (`<command> claude --resume <session>`) is read into the same session. Its Claude Code
 *    session id under ANY of the person's accounts makes it that session's (`chatOfConversation`): a chat's
 *    conversation carried to another account is never a new session there.
 *
 * Incremental and idempotent: a file is read from where the last read stopped (`engine_claude_transcripts`), a turn is
 * saved under an id made from Claude Code's own line id (saving it again changes nothing), a session running here is
 * not read while it runs, and a session deleted here is not brought back. Every turn read in was Claude Code's own, so
 * Claude Code has seen the session through it (`markSeenThrough`): it is never handed to Claude Code again as unseen.
 *
 * Terminal mode (./terminal): a session open in Claude Code's own terminal writes its file as it goes. A fresh one
 * (no Claude Code session yet) is read from its first byte (`adoptFromStart`), and when the terminal's program ends
 * its file is read once more with its last turn taken as it is (`ended`), before the session takes messages again.
 */
import { transcriptCopies } from './claude-transcript-copies.ts';
import { randomUUID } from 'node:crypto';
import { open, readdir, realpath, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { ColumnType, Kysely, Selectable } from 'kysely';
import type { Turn } from '@cuckcode/agent-runtime';
import { brand } from '../../../brand/brand.config.ts';
import { cliNamesOf } from '../../../brand/derive.ts';
import type { CodeSessionClaudeCode, GetCodeSessionClaudeCodeResult } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { accountsDb } from '../accounts/repo.ts';
import { openForCode } from '../code/workspace.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { visibleProjects } from '../code/projects-service.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { accountFolders } from '../engines/sign-in.ts';
import { queueSessionLearning } from '../memory/learning/queue.ts';
import type { FolderLink } from '@cuckcode/agent-runtime/areas';
import { areaOfFocus, folderLinksOf, rematchUnmatched, resolveCwd } from './claude-links.ts';
import { readTranscript, type TranscriptIdle, type TranscriptTurn } from './claude-transcript-parse.ts';
import { markSeenThrough } from './claude-handoff.ts';
import { liveTurnsOf } from './live.ts';
import { pgSessionStore, sessionsDb, type SessionOwner } from './store.ts';
import { turnEnded } from './wiring.ts';

/** How long a file must be unchanged before a turn that ends in words is taken as finished. */
export const SETTLED_MS = 2_000;
/** How long before an unfinished last turn is taken as it is (the run was stopped). */
export const QUIET_MS = 10 * 60_000;
/** The most of one file read per pass (a long transcript is read over several passes). */
const READ_BYTES = 8 * 1024 * 1024;
/** How often the app reads the folders on its own. */
export const SYNC_EVERY_MS = 5_000;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type TranscriptTables = {
  engine_claude_transcripts: {
    path: string;
    user_id: string;
    /** Null: a registered file outside every Claude account folder of this app (a plain `claude` run). */
    account_id: string | null;
    engine_session_id: string;
    session_id: string | null;
    project_id: string | null;
    origin: TranscriptOrigin;
    byte_offset: number;
    updated_at: Date;
    /** Where Claude Code ran (../engines/migrations/0004_claude_links.sql). */
    cwd: ColumnType<string | null, string | null | undefined, string | null>;
    focus_path: ColumnType<string | null, string | null | undefined, string | null>;
    area_id: ColumnType<string | null, string | null | undefined, string | null>;
  };
  engine_claude_sessions: {
    session_id: string;
    account_id: string;
    engine_session_id: string;
    updated_at: Date;
  };
};

type TranscriptOrigin = 'app' | 'terminal' | 'unmatched' | 'registered';

const tdb = (db: Kysely<CoreTables>) => db.$extendTables<TranscriptTables>();
const COMMAND = cliNamesOf(brand.app).command;

/** The command that reopens one of this app's sessions in Claude Code in a terminal. */
export const resumeCommandFor = (sessionId: string): string => `${COMMAND} claude --resume ${sessionId}`;

/** The person's own Claude accounts (subscriptions and their own Anthropic keys) whose folders are read. */
async function claudeAccountsOf(db: Kysely<CoreTables>, userId: string) {
  const rows = await accountsDb(db)
    .selectFrom('ai_accounts')
    .select(['id', 'label', 'kind', 'vendor', 'status'])
    .where('scope', '=', 'person')
    .where('owner_user_id', '=', userId)
    .execute();
  return rows.filter(
    (row) => row.status !== 'revoked' && (row.kind === 'claude-subscription' || row.vendor === 'anthropic'),
  );
}

/** Every transcript file under a config folder (`projects/*\/*.jsonl`), with its size and when it last changed. */
async function transcriptFiles(configDir: string) {
  const root = join(configDir, 'projects');
  const folders = await readdir(root, { withFileTypes: true }).catch(() => []);
  const files: { readonly path: string; readonly size: number; readonly mtimeMs: number }[] = [];
  for (const folder of folders) {
    if (!folder.isDirectory()) continue;
    const entries = await readdir(join(root, folder.name), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
      const path = join(root, folder.name, entry.name);
      const info = await stat(path).catch(() => null);
      if (info !== null) files.push({ path, size: info.size, mtimeMs: info.mtimeMs });
    }
  }
  return files;
}

/** The most one pass reads to finish a single turn bigger than the read window (then it is taken as it is). */
const MAX_READ_BYTES = 256 * 1024 * 1024;

/**
 * The turns from `offset`, a window at a time: the last turn closes only where the read reaches the file's end, and a
 * turn bigger than the window is read with a growing window from its start rather than stalling or being cut (a quiet
 * file's turns were closed at every 8 MiB chunk end, losing their tail). Exported for its proof.
 */
export async function readTurns(
  path: string,
  offset: number,
  size: number,
  idle: TranscriptIdle,
  now: number,
  window = READ_BYTES,
): Promise<ReturnType<typeof readTranscript>> {
  let span = window;
  for (;;) {
    const bytes = await readFrom(path, offset, size, span);
    const atEnd = offset + bytes.length >= size;
    const read = readTranscript(bytes, offset, idle, now, atEnd);
    if (atEnd || read.nextOffset > offset || span >= MAX_READ_BYTES) {
      return atEnd || read.nextOffset > offset ? read : readTranscript(bytes, offset, idle, now, true);
    }
    span = Math.min(span * 4, MAX_READ_BYTES);
  }
}

async function readFrom(path: string, offset: number, size: number, window = READ_BYTES): Promise<Buffer> {
  const length = Math.min(size - offset, window);
  if (length <= 0) return Buffer.alloc(0);
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

const real = async (path: string): Promise<string> => realpath(path).catch(() => path);

/** The person's projects and their folders (on this machine), each folder as its real path. */
async function projectFolders(services: AppServices, principal: Principal) {
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  return withTenant(services.db, owner, async (db) => {
    const rows = await visibleProjects(projectsDb(db), principal).select('p.id as pid').execute();
    const out: { readonly id: string; readonly dir: string }[] = [];
    for (const row of rows as unknown as { pid: string }[]) {
      const project = await openForCode(db, services, principal, row.pid, 'read').catch(() => null);
      if (project !== null) out.push({ id: project.id, dir: await real(project.dir) });
    }
    return out;
  });
}

/**
 * Everything a working folder can resolve to (./claude-links.ts): the person's linked folders (a checkout worked on in
 * place, a promoted area's folder) and their projects' own folders here.
 */
async function linksOf(services: AppServices, principal: Principal): Promise<readonly FolderLink[]> {
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const linked = await withTenant(services.db, owner, (db) => folderLinksOf(db, principal.userId)).catch(() => []);
  const own = await projectFolders(services, principal);
  return [
    ...own.map((project) => ({ projectId: project.id, folder: project.dir })),
    ...linked.map((link) => ({ projectId: link.projectId, folder: link.folder })),
  ];
}

/** The links each person's last pass saw: when they change, unmatched rows are looked at again. */
const seenLinks = new WeakMap<AppServices, Map<string, string>>();
const fingerprint = (links: readonly FolderLink[]): string =>
  links
    .map((link) => `${link.projectId}=${link.folder}`)
    .sort()
    .join('\n');

/** Forgets what the last pass saw, so the next one looks at unmatched rows again (a link or project was made). */
export function linksChanged(services: AppServices, userId: string): void {
  seenLinks.get(services)?.delete(userId);
}

/** A session's title from what was first asked in it. */
function titleOf(turns: readonly TranscriptTurn[]): string {
  const first = (turns[0]?.input ?? '').replace(/\s+/g, ' ').trim();
  return first === '' ? 'Claude Code session' : first.length > 60 ? `${first.slice(0, 59)}…` : first;
}

/** What one pass reads: only one project's files, and the Claude Code sessions whose program has ended. */
export interface SyncOnly {
  /** Only files of that project (a person's "Refresh"). */
  readonly projectId?: string;
  /** Claude Code session ids whose program ended (a terminal's): their last turn is taken as it is, nothing waits. */
  readonly ended?: readonly string[];
}

/** Claude Code sessions a terminal started fresh (./terminal): their file is read from its first byte. */
const fromStart = new WeakMap<AppServices, Set<string>>();

/**
 * Reads the Claude Code session `engineSessionId` (a new one a terminal started, already recorded for its session in
 * `engine_claude_sessions`) from its first byte when its file first shows, instead of taking it as an engine run's.
 */
export function adoptFromStart(services: AppServices, engineSessionId: string): void {
  let set = fromStart.get(services);
  if (set === undefined) {
    set = new Set();
    fromStart.set(services, set);
  }
  set.add(engineSessionId);
}

/** Whether the app's own pass reads the folders every few seconds (./module.ts starts it). */
const background = new WeakSet<AppServices>();
export const markBackgroundSync = (services: AppServices): void => {
  background.add(services);
};
export const backgroundSyncRuns = (services: AppServices): boolean => background.has(services);

export interface SyncResult {
  /** Sessions that gained turns in this pass, with how many. */
  readonly sessions: readonly { readonly sessionId: string; readonly turns: number; readonly created: boolean }[];
}

/** What one pass shares between its files. */
interface Pass {
  readonly services: AppServices;
  readonly principal: Principal;
  readonly owner: SessionOwner;
  readonly only: SyncOnly;
  readonly now: number;
  readonly out: { sessionId: string; turns: number; created: boolean }[];
  links: readonly FolderLink[] | null;
}

interface FileInfo {
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number;
}
type KnownRow = Selectable<TranscriptTables['engine_claude_transcripts']>;

async function linksFor(pass: Pass): Promise<readonly FolderLink[]> {
  pass.links ??= await linksOf(pass.services, pass.principal);
  return pass.links;
}

/**
 * The chat whose Claude Code conversation `engineSessionId` is: its id for `account`, else its id for ANY account of
 * the person's, which is then recorded for `account` too. A file whose conversation is already a chat's (a switched
 * chat's copy, ./claude-account-carry.ts, found before the switch recorded it) is that chat's, never a new one
 * (2026-12-01: a chat switched to another account was duplicated). Undefined: no chat's.
 */
async function chatOfConversation(
  services: AppServices,
  owner: SessionOwner,
  account: string,
  engineSessionId: string,
): Promise<{ readonly session_id: string } | undefined> {
  return withTenant(services.db, owner, async (db) => {
    const ids = await tdb(db)
      .selectFrom('engine_claude_sessions')
      .select(['session_id', 'account_id'])
      .where('engine_session_id', '=', engineSessionId)
      .orderBy('updated_at', 'desc')
      .execute();
    const own = ids.find((row) => row.account_id === account);
    if (own !== undefined) return own;
    for (const row of ids) {
      const mine = await sessionsDb(db)
        .selectFrom('agent_sessions')
        .select('id')
        .where('id', '=', row.session_id)
        .where('user_id', '=', owner.userId)
        .executeTakeFirst();
      if (mine === undefined) continue;
      await tdb(db)
        .insertInto('engine_claude_sessions')
        .values({
          session_id: row.session_id,
          account_id: account,
          engine_session_id: engineSessionId,
          updated_at: services.now(),
        })
        .onConflict((conflict) => conflict.columns(['session_id', 'account_id']).doNothing())
        .execute();
      return row;
    }
    return undefined;
  });
}

/**
 * Reads one transcript file from where it stopped (see the header). `account`: the Claude account whose folder holds
 * it, or null for a registered file outside them. Never throws for one bad file: it is skipped and logged.
 */
async function readOne(pass: Pass, file: FileInfo, account: string | null, known: KnownRow | undefined): Promise<void> {
  const { services, principal, owner, only, now } = pass;
  if (known !== undefined && (known.origin === 'unmatched' || known.byte_offset >= file.size)) return;
  // A session deleted here stays deleted.
  if (known?.session_id === null && known.origin !== 'registered') return;
  if (only.projectId !== undefined && known !== undefined && known.project_id !== only.projectId) return;
  const age = now - file.mtimeMs;
  // A terminal's program that ended writes nothing more: its last turn is taken as it is.
  const ended = only.ended?.includes(known?.engine_session_id ?? basename(file.path, '.jsonl')) === true;
  const idle: TranscriptIdle = ended || age >= QUIET_MS ? 'quiet' : age >= SETTLED_MS ? 'settled' : 'active';
  const offset = known?.byte_offset ?? 0;
  const read = await readTurns(file.path, offset, file.size, idle, now);
  const engineSessionId = read.engineSessionId ?? known?.engine_session_id ?? basename(file.path, '.jsonl');
  let sessionId = known?.session_id ?? null;
  let created = false;
  if (known === undefined && account !== null) {
    // A session of this app ran it (its turns are saved): only what comes after it now is read.
    const mapped = await chatOfConversation(services, owner, account, engineSessionId);
    if (mapped !== undefined) {
      // A terminal's fresh session (./terminal) is read from its first byte: nothing of it was saved by a relay.
      const adopted = fromStart.get(services)?.delete(engineSessionId) === true;
      await saveRow(services, owner, {
        path: file.path,
        account,
        engineSessionId,
        sessionId: mapped.session_id,
        projectId: null,
        origin: 'app',
        offset: adopted ? 0 : file.size,
        cwd: read.cwd,
      });
      if (!adopted) return;
      sessionId = mapped.session_id;
    }
  }
  if (sessionId === null) {
    // The project: the registration's (the run's own hook resolved it), else the working folder resolved over the
    // person's links and project folders (an exact link, the nearest linked folder above, a worktree's main checkout).
    let place: { projectId: string; focusPath: string | null; areaId: string | null };
    if (known?.origin === 'registered' && known.project_id !== null) {
      place = { projectId: known.project_id, focusPath: known.focus_path ?? null, areaId: known.area_id ?? null };
    } else {
      // Just written and unknown: it may be a run of this app's that has not said its id yet. Next pass.
      if (idle === 'active' || read.cwd === null) return;
      const found = await resolveCwd(await linksFor(pass), read.cwd);
      if (found === null) {
        await saveRow(services, owner, {
          path: file.path,
          account,
          engineSessionId,
          sessionId: null,
          projectId: null,
          origin: 'unmatched',
          offset: file.size,
          cwd: read.cwd,
        });
        return;
      }
      const areaId = await withTenant(services.db, owner, (db) => areaOfFocus(db, found.projectId, found.focusPath));
      place = { projectId: found.projectId, focusPath: found.focusPath, areaId };
    }
    if (only.projectId !== undefined && place.projectId !== only.projectId) return;
    if (read.turns.length === 0) return; // nothing finished yet: the session is made with its first turn
    const session = await pgSessionStore({ services, owner, newId: randomUUID }).createSession({
      projectId: place.projectId,
      profile: 'code',
      mode: 'ask',
      title: titleOf(read.turns),
      parentId: null,
      subagent: null,
    });
    const focus = place;
    // The run's folder is the session's focus (its area the session's primary area for memory).
    await withTenant(services.db, owner, (db) =>
      sessionsDb(db)
        .updateTable('agent_sessions')
        .set({ focus_path: focus.focusPath, area_id: focus.areaId, claude_code: 1 }) // a terminal's session is a Claude Code one
        .where('id', '=', session.id)
        .execute(),
    );
    sessionId = session.id;
    created = true;
    if (account !== null)
      await withTenant(services.db, owner, (db) =>
        tdb(db)
          .insertInto('engine_claude_sessions')
          .values({
            session_id: session.id,
            account_id: account,
            engine_session_id: engineSessionId,
            updated_at: services.now(),
          })
          .onConflict((conflict) => conflict.columns(['session_id', 'account_id']).doNothing())
          .execute(),
      );
    await saveRow(services, owner, {
      path: file.path,
      account,
      engineSessionId,
      sessionId: session.id,
      projectId: place.projectId,
      origin: 'terminal',
      offset,
      cwd: read.cwd ?? known?.cwd ?? null,
      focusPath: place.focusPath,
      areaId: place.areaId,
    });
  }
  // A turn of this session running here now writes the same file: it is saved by its own relay.
  if (liveTurnsOf(services).running(sessionId) !== null) return;
  const saved = await saveTurns(services, principal, owner, sessionId, read.turns);
  await withTenant(services.db, owner, (db) =>
    tdb(db)
      .updateTable('engine_claude_transcripts')
      .set({ byte_offset: read.nextOffset, updated_at: services.now() })
      .where('path', '=', file.path)
      .execute(),
  );
  if (saved > 0 || created) pass.out.push({ sessionId, turns: saved, created });
}

/**
 * Reads the person's registered transcripts, then every Claude account folder of theirs, once (see the header).
 * `projectId`: only files of that project (a person's "Refresh"). Never throws for one bad file: it is skipped and
 * logged.
 */
export async function syncClaudeTranscripts(
  services: AppServices,
  principal: Principal,
  only: SyncOnly = {},
): Promise<SyncResult> {
  if (!modulesRun(services, ['accounts', 'engines'])) return { sessions: [] };
  const orgId = principal.org?.id;
  if (orgId === undefined) return { sessions: [] };
  const owner: SessionOwner = { userId: principal.userId, orgId };
  const root = enginesRoot(services);
  const accounts = await withTenant(services.db, owner, (db) => claudeAccountsOf(db, principal.userId));
  const pass: Pass = { services, principal, owner, only, now: services.now().getTime(), out: [], links: null };
  const known = async (path: string) =>
    withTenant(services.db, owner, (db) =>
      tdb(db).selectFrom('engine_claude_transcripts').selectAll().where('path', '=', path).executeTakeFirst(),
    );
  const configs = accounts.map((account) => ({ id: account.id, dir: accountFolders(root, orgId, account.id).config }));
  // Links or projects changed since the last pass: what nothing matched is looked at again (./claude-links.ts).
  const links = await linksFor(pass);
  const print = fingerprint(links);
  const seen = seenLinks.get(services) ?? new Map<string, string>();
  seenLinks.set(services, seen);
  if (seen.get(principal.userId) !== print) {
    await rematchUnmatched(services, principal, links).catch((error: unknown) => {
      services.log.warn({ err: error }, 'sessions: unmatched Claude Code transcripts were not looked at again');
    });
    seen.set(principal.userId, print);
  }
  const done = new Set<string>();
  // 1. Exactly the files runs registered (their hooks named them, for a project the person set up).
  const registered = await withTenant(services.db, owner, (db) =>
    tdb(db)
      .selectFrom('engine_claude_transcripts')
      .selectAll()
      .where('user_id', '=', principal.userId)
      .where((eb) =>
        eb.or([eb('origin', '=', 'registered'), eb.and([eb('origin', '=', 'terminal'), eb('account_id', 'is', null)])]),
      )
      .execute(),
  );
  for (const row of registered) {
    done.add(row.path);
    try {
      const info = await stat(row.path).catch(() => null);
      if (info?.isFile() !== true) continue;
      await readOne(pass, { path: row.path, size: info.size, mtimeMs: info.mtimeMs }, row.account_id, row);
    } catch (error) {
      services.log.warn({ err: error, file: basename(row.path) }, 'sessions: a Claude Code transcript was not read');
    }
  }
  // 2. Every file under the person's Claude account folders.
  for (const account of configs) {
    for (const file of await transcriptFiles(account.dir)) {
      if (done.has(file.path)) continue;
      try {
        await readOne(pass, file, account.id, await known(file.path));
      } catch (error) {
        services.log.warn({ err: error, file: basename(file.path) }, 'sessions: a Claude Code transcript was not read');
      }
    }
  }
  return { sessions: pass.out };
}

/** The person's Claude accounts and each one's config folder (where its runs' transcripts live), or none. */
export async function claudeAccountConfigs(
  services: AppServices,
  principal: Principal,
): Promise<readonly { readonly id: string; readonly dir: string }[]> {
  const orgId = principal.org?.id;
  if (orgId === undefined || !modulesRun(services, ['accounts', 'engines'])) return [];
  const owner = { userId: principal.userId, orgId };
  const accounts = await withTenant(services.db, owner, (db) => claudeAccountsOf(db, principal.userId));
  const root = enginesRoot(services);
  return accounts.map((account) => ({ id: account.id, dir: accountFolders(root, orgId, account.id).config }));
}

/** One pass at a time per app (the timer, a person's Refresh): two passes never both make a session for one file. */
const passes = new WeakMap<AppServices, Promise<unknown>>();
export function syncClaudeTranscriptsOnce(
  services: AppServices,
  principal: Principal,
  only: SyncOnly = {},
): Promise<SyncResult> {
  const before = passes.get(services) ?? Promise.resolve();
  const next = before.catch(() => undefined).then(() => syncClaudeTranscripts(services, principal, only));
  passes.set(services, next);
  return next;
}

async function saveRow(
  services: AppServices,
  owner: SessionOwner,
  row: {
    readonly path: string;
    readonly account: string | null;
    readonly engineSessionId: string;
    readonly sessionId: string | null;
    readonly projectId: string | null;
    readonly origin: TranscriptOrigin;
    readonly offset: number;
    readonly cwd?: string | null;
    readonly focusPath?: string | null;
    readonly areaId?: string | null;
  },
): Promise<void> {
  const values = {
    path: row.path,
    user_id: owner.userId,
    account_id: row.account,
    engine_session_id: row.engineSessionId.slice(0, 200),
    session_id: row.sessionId,
    project_id: row.projectId,
    origin: row.origin,
    byte_offset: row.offset,
    updated_at: services.now(),
    cwd: row.cwd === undefined || row.cwd === null ? null : row.cwd.slice(0, 4096),
    focus_path: row.focusPath ?? null,
    area_id: row.areaId ?? null,
  };
  await withTenant(services.db, owner, (db) =>
    tdb(db)
      .insertInto('engine_claude_transcripts')
      .values(values)
      .onConflict((conflict) =>
        conflict.column('path').doUpdateSet({
          session_id: values.session_id,
          origin: values.origin,
          byte_offset: values.byte_offset,
          updated_at: values.updated_at,
          ...(row.projectId === null ? {} : { project_id: values.project_id }),
          ...(values.cwd === null ? {} : { cwd: values.cwd }),
          ...(row.focusPath === undefined ? {} : { focus_path: values.focus_path, area_id: values.area_id }),
        }),
      )
      .execute(),
  );
}

/** Saves the finished turns into the session (by their own ids: saving again changes nothing) and asks for learning. */
async function saveTurns(
  services: AppServices,
  principal: Principal,
  owner: SessionOwner,
  sessionId: string,
  turns: readonly TranscriptTurn[],
): Promise<number> {
  if (turns.length === 0) return 0;
  const store = pgSessionStore({ services, owner, newId: randomUUID });
  const session = await store.getSession(sessionId);
  if (session === null) return 0;
  let last: Turn | null = null;
  for (const read of turns) {
    const turn: Turn = {
      id: read.id,
      sessionId,
      status: 'done',
      input: read.input,
      steps: read.steps,
      startedAt: read.startedAt,
      endedAt: read.endedAt,
      error: null,
    };
    await store.saveTurn(turn);
    last = turn;
  }
  await store.updateSession(sessionId, {});
  if (last === null) return turns.length;
  // Claude Code ran these turns itself: it has seen the session through the newest, so none is handed to it again.
  await markSeenThrough(services, owner, sessionId, last.id).catch((error: unknown) => {
    services.log.warn({ err: error, sessionId }, 'sessions: a Claude Code transcript’s handoff mark was not kept');
  });
  if (!modulesRun(services, ['memory', 'memory-documents'])) {
    // One pass per session after it goes quiet (deduplicated): the learner reads what came after its last pass.
    queueSessionLearning(services, principal, session, last);
    return turns.length;
  }
  // The learner, and the project's handoff as after a turn here (./wiring.ts › `turnEnded`; kept when the terminal's
  // Claude Code wrote its own with `update_project_document`), so the next session, here or in a terminal, starts
  // from it. Read in after the fact, possibly long after and in any order: written only when it is the newest.
  const ended = last.endedAt ?? last.startedAt;
  await turnEnded(services, principal, session, last, {
    endedAt: ended,
    activityOf: async (other) => {
      const [newest] = await store.listTurns(other, { limit: 1 });
      return newest === undefined ? null : (newest.endedAt ?? newest.startedAt);
    },
  }).catch((error: unknown) => {
    services.log.warn({ err: error, sessionId }, 'sessions: a terminal turn’s handoff was not written');
  });
  return turns.length;
}

/**
 * After an engine turn of `sessionId` (./on-claude-code.ts): its transcript file is marked read to its end, so what the
 * relay already saved is never read again; only a terminal's later turns are (`<command> claude --resume`).
 */
export async function consumeClaudeTranscript(
  services: AppServices,
  owner: SessionOwner,
  place: { readonly accountId: string; readonly configDir: string },
  engineSessionId: string,
  sessionId: string,
): Promise<void> {
  const files = await transcriptFiles(place.configDir);
  const file = files.find((candidate) => basename(candidate.path, '.jsonl') === engineSessionId);
  if (file === undefined) return;
  // A file already known (a terminal's session continued here) keeps where it came from; only its offset moves.
  const moved = await withTenant(services.db, owner, (db) =>
    tdb(db)
      .updateTable('engine_claude_transcripts')
      .set({ byte_offset: file.size, updated_at: services.now() })
      .where('path', '=', file.path)
      .executeTakeFirst(),
  );
  if (Number(moved.numUpdatedRows) > 0) return;
  await saveRow(services, owner, {
    path: file.path,
    account: place.accountId,
    engineSessionId,
    sessionId,
    projectId: null,
    origin: 'app',
    offset: file.size,
  });
}

/**
 * A conversation a rewind left behind (./claude-rewind.ts): its file is never read into the session again, not even
 * what a terminal adds to it later (`claude --resume <old id>` would bring the rewound turns back). It is known as read
 * to its end with no session, as a session deleted here is.
 */
export async function retireClaudeTranscript(
  services: AppServices,
  owner: SessionOwner,
  place: { readonly accountId: string; readonly configDir: string },
  engineSessionId: string,
): Promise<void> {
  const file = (await transcriptFiles(place.configDir)).find(
    (candidate) => basename(candidate.path, '.jsonl') === engineSessionId,
  );
  if (file === undefined) return;
  await saveRow(services, owner, {
    path: file.path,
    account: place.accountId,
    engineSessionId,
    sessionId: null,
    projectId: null,
    origin: 'app',
    offset: file.size,
  });
}

/** Where Claude Code keeps the session `engineSessionId` under `configDir` (its newest copy, whichever project folder), or null. */
export async function transcriptFileOf(
  configDir: string,
  engineSessionId: string,
): Promise<{ readonly path: string; readonly size: number; readonly cwd: string | null } | null> {
  const file = (await transcriptCopies(configDir, engineSessionId))[0];
  if (file === undefined) return null;
  // Where it ran: the first line that says (a session's first lines carry its working folder).
  const read = readTranscript(await readFrom(file.path, 0, Math.min(file.size, 64 * 1024)), 0, 'active', Date.now());
  return { path: file.path, size: file.size, cwd: read.cwd };
}

/**
 * Before a terminal resumes `engineSessionId` of `sessionId` (./terminal): a file the reader does not know yet is known
 * from where it ends now, so what the terminal adds is read into the session and nothing before it is read twice (an
 * engine run's turns are saved by its relay). A file already known keeps its place: what it has not read yet is read.
 */
export async function holdTranscriptPlace(
  services: AppServices,
  owner: SessionOwner,
  place: { readonly accountId: string; readonly path: string; readonly size: number; readonly cwd: string | null },
  engineSessionId: string,
  sessionId: string,
): Promise<void> {
  const known = await withTenant(services.db, owner, (db) =>
    tdb(db).selectFrom('engine_claude_transcripts').select('path').where('path', '=', place.path).executeTakeFirst(),
  );
  if (known !== undefined) return;
  await saveRow(services, owner, {
    path: place.path,
    account: place.accountId,
    engineSessionId,
    sessionId,
    projectId: null,
    origin: 'app',
    offset: place.size,
    cwd: place.cwd,
  });
}

/** Where each session ran on Claude Code: started in a terminal, or run here as an engine run (others: not at all). */
export async function claudeOriginsOf(
  db: Kysely<CoreTables>,
  sessionIds: readonly string[],
): Promise<ReadonlyMap<string, 'claude-code' | 'claude-code-terminal'>> {
  const out = new Map<string, 'claude-code' | 'claude-code-terminal'>();
  if (sessionIds.length === 0) return out;
  const engine = await tdb(db)
    .selectFrom('engine_claude_sessions')
    .select('session_id')
    .where('session_id', 'in', [...sessionIds])
    .execute()
    .catch(() => []);
  for (const row of engine) out.set(row.session_id, 'claude-code');
  const terminal = await tdb(db)
    .selectFrom('engine_claude_transcripts')
    .select('session_id')
    .where('origin', '=', 'terminal')
    .where('session_id', 'in', [...sessionIds])
    .execute()
    .catch(() => []);
  for (const row of terminal) if (row.session_id !== null) out.set(row.session_id, 'claude-code-terminal');
  return out;
}

/** A session's Claude Code side as the header shows it (./runs-on.ts): null when it never ran on Claude Code. */
export async function claudeCodeViewOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<CodeSessionClaudeCode | null> {
  if (owner.orgId === null || !modulesRun(services, ['accounts', 'engines'])) return null;
  return withTenant(services.db, owner, async (db) => {
    const link = await tdb(db)
      .selectFrom('engine_claude_sessions')
      .selectAll()
      .where('session_id', '=', sessionId)
      .orderBy('updated_at', 'desc')
      .executeTakeFirst();
    if (link === undefined) return null;
    const account = await accountsDb(db)
      .selectFrom('ai_accounts')
      .select(['id', 'label'])
      .where('id', '=', link.account_id)
      .executeTakeFirst();
    if (account === undefined) return null;
    const terminal = await tdb(db)
      .selectFrom('engine_claude_transcripts')
      .select('path')
      .where('session_id', '=', sessionId)
      .where('origin', '=', 'terminal')
      .executeTakeFirst();
    return {
      engineSessionId: link.engine_session_id,
      account: { id: account.id, label: account.label },
      startedIn: terminal === undefined ? 'app' : 'terminal',
      command: resumeCommandFor(sessionId),
    };
  });
}

/**
 * What `<command> claude --resume <session>` needs on this machine: the session's Claude Code side, the account's own
 * config folder (where Claude Code keeps the session) and the project's folder (where it ran). Null when the session
 * is not the person's or never ran on Claude Code.
 */
export async function claudeCodeOf(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<GetCodeSessionClaudeCodeResult | null> {
  const orgId = principal.org?.id;
  if (orgId === undefined) return null;
  const owner = { userId: principal.userId, orgId };
  const view = await claudeCodeViewOf(services, owner, sessionId);
  if (view === null) return null;
  return withTenant(services.db, owner, async (db) => {
    const session = await sessionsDb(db)
      .selectFrom('agent_sessions')
      .select(['id', 'project_id'])
      .where('id', '=', sessionId)
      .where('user_id', '=', principal.userId)
      .executeTakeFirst();
    if (session === undefined) return null;
    const project = await openForCode(db, services, principal, session.project_id, 'read');
    // Where Claude Code ran it (a linked checkout, a subfolder, a worktree): `--resume` reopens it there when it can.
    const ran = await tdb(db)
      .selectFrom('engine_claude_transcripts')
      .select('cwd')
      .where('session_id', '=', sessionId)
      .where('cwd', 'is not', null)
      .orderBy('updated_at', 'desc')
      .executeTakeFirst();
    return {
      ...view,
      sessionId,
      projectId: session.project_id,
      configFolder: accountFolders(enginesRoot(services), orgId, view.account.id).config,
      projectFolder: project.dir,
      cwd: ran?.cwd ?? null,
    };
  });
}

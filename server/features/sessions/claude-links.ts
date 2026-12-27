/**
 * Linked folders and Claude Code runs that name their own transcript (cc/areas-link, 2026-11-21: a monorepo
 * stays ONE project; a plain `claude` run in a subfolder or a worktree of a linked checkout reaches the project, by
 * explicit per-project consent: `<command> claude setup` writes the hooks, never a scan of a home folder).
 *
 *  - `code_folder_links` (../engines/migrations/0004_claude_links.sql): the person's linked folders. The CLI links a
 *    folder when it records one (`putCodeFolderLink`), the link resolver reads them (`listCodeFolderLinks`), and an
 *    area promoted in place adds the area's folder here.
 *  - `registerClaudeTranscript`: a run's SessionStart / SessionEnd hook names its transcript file, its working folder
 *    and its focus; the row (`origin: registered`) is read first by the transcript sync (./claude-transcripts.ts) and
 *    becomes a session of the project, with its focus and area, at its first finished turn.
 *  - `resolveCwd`: the SAME resolver the CLI uses (`resolveFolderLink`: exact, nearest linked ancestor, a worktree's
 *    main checkout) over the person's links and project folders, for a transcript nobody registered.
 *  - `rematchUnmatched`: an `unmatched` row is looked at again whenever the links or projects change, and becomes
 *    `registered` (read from the start) when its folder now resolves.
 */
import { execFile } from 'node:child_process';
import { open, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, resolve as resolvePath } from 'node:path';
import type { ColumnType, Generated, Kysely } from 'kysely';
import {
  areaForPath,
  normalizeAreaPath,
  resolveFolderLink,
  type FolderLink,
  type FolderResolution,
  type GitCheckout,
} from '@cuckcode/agent-runtime/areas';
import type {
  CodeFolderLink,
  RegisterClaudeTranscriptRequest,
  RegisterClaudeTranscriptResult,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { projectsDb } from '../code/projects-repo.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type LinkTables = {
  code_folder_links: {
    id: Generated<string>;
    user_id: string;
    project_id: string;
    folder: string;
    created_at: ColumnType<Date, Date | undefined, Date>;
  };
};

export const linksDb = (db: Kysely<CoreTables>) => db.$extendTables<LinkTables>();

const GIT_TIMEOUT_MS = 5_000;

const real = async (folder: string): Promise<string> => realpath(folder).catch(() => resolvePath(folder));

/** Git's answer for `folder` (its checkout's top and a worktree's main checkout), or null (no git, no folder). */
export async function gitCheckoutOf(folder: string): Promise<GitCheckout | null> {
  const out = await new Promise<string | null>((done) => {
    execFile(
      'git',
      ['-C', folder, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'],
      {
        timeout: GIT_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 1 << 20,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      },
      (error, stdout) => {
        done(error === null ? stdout : null);
      },
    );
  });
  if (out === null) return null;
  const [top, common] = out.split(/\r?\n/).map((line) => line.trim());
  if (top === undefined || top === '' || common === undefined || common === '') return null;
  const toplevel = await real(top);
  const commonDir = await real(common);
  const main = basename(commonDir) === '.git' ? await real(dirname(commonDir)) : null;
  return { toplevel, mainCheckout: main === null || main === toplevel ? null : main };
}

const linkOf = (row: { project_id: string; folder: string; created_at: Date | string }): CodeFolderLink => ({
  projectId: row.project_id,
  folder: row.folder,
  createdAt: new Date(row.created_at).toISOString(),
});

/** The person's linked folders, newest first. */
export async function folderLinksOf(db: Kysely<CoreTables>, userId: string): Promise<readonly CodeFolderLink[]> {
  const rows = await linksDb(db)
    .selectFrom('code_folder_links')
    .select(['project_id', 'folder', 'created_at'])
    .where('user_id', '=', userId)
    .orderBy('created_at', 'desc')
    .execute();
  return rows.map(linkOf);
}

/** Links `folder` to `projectId` (moving it from any other project of the person's). The caller checked the project. */
export async function putFolderLink(
  db: Kysely<CoreTables>,
  userId: string,
  projectId: string,
  folder: string,
  now: Date,
): Promise<CodeFolderLink> {
  const row = await linksDb(db)
    .insertInto('code_folder_links')
    .values({ user_id: userId, project_id: projectId, folder, created_at: now })
    .onConflict((conflict) =>
      conflict.columns(['user_id', 'folder']).doUpdateSet({ project_id: projectId, created_at: now }),
    )
    .returning(['project_id', 'folder', 'created_at'])
    .executeTakeFirstOrThrow();
  return linkOf(row);
}

/** Drops the person's link of `folder` when it still points at `projectId` (a demoted area's folder goes home). */
export async function removeFolderLink(
  db: Kysely<CoreTables>,
  userId: string,
  projectId: string,
  folder: string,
): Promise<void> {
  await linksDb(db)
    .deleteFrom('code_folder_links')
    .where('user_id', '=', userId)
    .where('project_id', '=', projectId)
    .where('folder', '=', folder)
    .execute();
}

/** The confirmed area of `projectId` holding `focusPath` (promoted areas no longer scope it), or null. */
export async function areaOfFocus(
  db: Kysely<CoreTables>,
  projectId: string,
  focusPath: string | null,
): Promise<string | null> {
  if (focusPath === null) return null;
  const rows = await projectsDb(db)
    .selectFrom('code_project_areas')
    .select(['id', 'path', 'status', 'promoted_project_id'])
    .where('project_id', '=', projectId)
    .where('status', '=', 'confirmed')
    .execute()
    .catch(() => []);
  return (
    areaForPath(
      rows.filter((row) => row.promoted_project_id === null),
      focusPath,
    )?.id ?? null
  );
}

/** A focus path in its stored form, or null (the root, or something that is no root-relative path). */
export function focusOf(path: string | null | undefined): string | null {
  if (path === null || path === undefined) return null;
  try {
    return normalizeAreaPath(path);
  } catch {
    return null;
  }
}

/** Tests' negative control only: the resolver as it was (an exact folder or nothing). */
let exactOnly = false;
export function setExactOnlyResolution(on: boolean): void {
  exactOnly = on;
}

/** `cwd` resolved over `links` (the person's linked folders and project folders) and git, as the CLI resolves it. */
export async function resolveCwd(links: readonly FolderLink[], cwd: string): Promise<FolderResolution | null> {
  const folder = await real(cwd);
  const exists = await stat(folder).catch(() => null);
  const git = exists?.isDirectory() === true ? await gitCheckoutOf(folder) : null;
  const made: FolderLink[] = [];
  for (const link of links) made.push({ projectId: link.projectId, folder: await real(link.folder) });
  // This server is the person's own engine: their home folder is never an ancestor link (link.ts).
  const home = await real(homedir());
  return resolveFolderLink(made, folder, git, exactOnly ? { mutant: 'exact-only', home } : { home });
}

/** The first `cwd` a transcript file names (its first lines), or null. */
export async function cwdOfFile(path: string): Promise<string | null> {
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(path, 'r');
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    for (const line of buffer.subarray(0, bytesRead).toString('utf8').split('\n')) {
      try {
        const cwd = (JSON.parse(line) as { readonly cwd?: unknown }).cwd;
        if (typeof cwd === 'string' && cwd !== '') return cwd;
      } catch {
        // A cut last line, or not JSON: look further.
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type RegisteredTables = {
  engine_claude_transcripts: {
    path: string;
    user_id: string;
    account_id: string | null;
    engine_session_id: string;
    session_id: string | null;
    project_id: string | null;
    origin: 'app' | 'terminal' | 'unmatched' | 'registered';
    byte_offset: number;
    updated_at: Date;
    cwd: string | null;
    focus_path: string | null;
    area_id: string | null;
  };
};
const rdb = (db: Kysely<CoreTables>) => db.$extendTables<RegisteredTables>();

/**
 * Records a run's transcript for `projectId` (the caller checked the person may read it). A file already a session
 * here (an engine run's own, or a terminal's) keeps where it came from: only a missing working folder is filled in.
 * An unmatched or unknown file becomes `registered`, read from its start by the next sync.
 */
export async function registerTranscript(
  services: AppServices,
  principal: Principal,
  projectId: string,
  body: RegisterClaudeTranscriptRequest,
  accountOf: (path: string) => string | null,
): Promise<RegisterClaudeTranscriptResult> {
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const path = await real(body.transcriptPath);
  const focusPath = focusOf(body.focusPath);
  return withTenant(services.db, owner, async (db) => {
    const areaId = await areaOfFocus(db, projectId, focusPath);
    const known = await rdb(db)
      .selectFrom('engine_claude_transcripts')
      .selectAll()
      .where('path', '=', path)
      .executeTakeFirst();
    if (known !== undefined && known.user_id !== principal.userId) return { sessionId: null, areaId };
    if (known !== undefined && (known.origin === 'app' || known.origin === 'terminal')) {
      if (known.cwd === null)
        await rdb(db)
          .updateTable('engine_claude_transcripts')
          .set({ cwd: body.cwd, updated_at: services.now() })
          .where('path', '=', path)
          .execute();
      return { sessionId: known.session_id, areaId };
    }
    const values = {
      path,
      user_id: principal.userId,
      account_id: accountOf(path),
      engine_session_id: body.engineSessionId.slice(0, 200),
      session_id: null,
      project_id: projectId,
      origin: 'registered' as const,
      byte_offset: known?.origin === 'registered' ? known.byte_offset : 0,
      updated_at: services.now(),
      cwd: body.cwd,
      focus_path: focusPath,
      area_id: areaId,
    };
    await rdb(db)
      .insertInto('engine_claude_transcripts')
      .values(values)
      .onConflict((conflict) =>
        conflict.column('path').doUpdateSet({
          project_id: values.project_id,
          origin: values.origin,
          byte_offset: values.byte_offset,
          cwd: values.cwd,
          focus_path: values.focus_path,
          area_id: values.area_id,
          updated_at: values.updated_at,
        }),
      )
      .execute();
    return { sessionId: null, areaId };
  });
}

/** The session a transcript file is here now (after a sync), or null. */
export async function sessionOfTranscript(
  services: AppServices,
  principal: Principal,
  transcriptPath: string,
): Promise<string | null> {
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const path = await real(transcriptPath);
  const row = await withTenant(services.db, owner, (db) =>
    rdb(db)
      .selectFrom('engine_claude_transcripts')
      .select(['session_id', 'user_id'])
      .where('path', '=', path)
      .executeTakeFirst(),
  );
  return row?.user_id === principal.userId ? row.session_id : null;
}

/**
 * Looks at every `unmatched` row of the person's again over `links` (see the header): a row whose folder now
 * resolves becomes `registered` for that project, with its focus and area, read again from byte 0. Answers how many
 * matched.
 */
export async function rematchUnmatched(
  services: AppServices,
  principal: Principal,
  links: readonly FolderLink[],
): Promise<number> {
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const rows = await withTenant(services.db, owner, (db) =>
    rdb(db)
      .selectFrom('engine_claude_transcripts')
      .select(['path', 'cwd'])
      .where('user_id', '=', principal.userId)
      .where('origin', '=', 'unmatched')
      .execute(),
  );
  let matched = 0;
  for (const row of rows) {
    const cwd = row.cwd ?? (await cwdOfFile(row.path));
    if (cwd === null) continue;
    const found = await resolveCwd(links, cwd);
    if (found === null) {
      if (row.cwd === null)
        await withTenant(services.db, owner, (db) =>
          rdb(db).updateTable('engine_claude_transcripts').set({ cwd }).where('path', '=', row.path).execute(),
        );
      continue;
    }
    await withTenant(services.db, owner, async (db) => {
      const areaId = await areaOfFocus(db, found.projectId, found.focusPath);
      await rdb(db)
        .updateTable('engine_claude_transcripts')
        .set({
          origin: 'registered',
          project_id: found.projectId,
          byte_offset: 0,
          cwd,
          focus_path: found.focusPath,
          area_id: areaId,
          updated_at: services.now(),
        })
        .where('path', '=', row.path)
        .where('origin', '=', 'unmatched')
        .execute();
    });
    matched += 1;
  }
  return matched;
}

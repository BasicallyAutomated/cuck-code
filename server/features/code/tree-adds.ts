/**
 * Adding to a project from the Code tab's file tree: a new folder (`createCodeFolder`) and an uploaded file put into
 * the project's folder byte for byte (`placeCodeUpload`, text or binary). A new FILE is `writeCodeFile` with
 * `baseEtag: null` (./files.ts), which refuses a name that is taken.
 *
 * Every path goes through the same rules as a save: lexically inside the project (`normalizeRelative`), never `.git`
 * (at any depth: a nested repository's hooks would run) nor one of the project's protected globs, and each name a
 * plain one (no control characters, no `\`, at most 255 bytes). The bytes land through the tool host's own
 * confinement: the folder is resolved by `NodeFs.directory` (a symlink that leaves the project is refused), and the
 * file itself is opened with O_NOFOLLOW (a link at the name is never followed). The upload must be the caller's own
 * finished one that nothing else uses (not filed in Files, not on a chat message); the placement claims it, and the
 * uploads collection deletes it once the placement commits. A refusal (`conflict` for `ask`, so the app can ask and
 * send it again with a choice) leaves the upload usable. Each addition is audited (`project.filesAdded`).
 *
 * No file IO runs inside a transaction (2026-11-25, apphost): SQLite has ONE connection, and a request transaction
 * held through the storage limit's walk of the projects root (22 s there) or a copy made every other request wait
 * until the connection guard failed them. The routes run on the system handle (`db: 'system'`, ./module.ts): the
 * checks and the bytes happen outside, then one short transaction (`tenant`) claims the upload and writes the audit
 * row, and a placement whose claim fails takes its bytes back out.
 *
 * `treeAddSeams.mutant` plants one broken rule at a time for ./tree-adds.test.ts (the negative controls).
 */
import { constants, renameSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import type { Kysely } from 'kysely';
import type {
  CodeFolderCreated,
  CodeUploadConflictChoice,
  CodeUploadPlaced,
  CreateCodeFolderRequest,
  PlaceCodeUploadRequest,
} from '../../../src/api/contract/index.ts';
import { NodeFs } from '../../../packages/tool-host/src/node/index.ts';
import {
  baseName,
  joinRelative,
  normalizeRelative,
  parentOf,
  ProtectedPaths,
} from '../../../packages/tool-host/src/policy/paths.ts';
import { ToolFailure } from '../../../packages/tool-host/src/protocol/errors.ts';
import { LOCAL_ORG_ID, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, HttpError, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { assertFits } from '../storage/limits.ts';
import { projectsRoot } from '../storage/module.ts';
import { scheduleGc } from '../uploads/module.ts';
import { uploadsDb } from '../uploads/repo.ts';
import { TOOL_ERROR_TO_API } from './tools.ts';
import type { OpenProject } from './workspace.ts';
import { uploadLimitsOf } from '../storage/upload-limits.ts';

/** One planted broken rule at a time, for the tests' negative controls (never set outside them). */
export const treeAddSeams: {
  mutant:
    | 'skipProtected'
    | 'skipConfinement'
    | 'ignoreConflict'
    | 'anyUpload'
    | 'keepUpload'
    | 'referencedUpload'
    | 'skipLimit'
    | 'windowsNames'
    | undefined;
} = { mutant: undefined };

/** The longest name one folder entry may have, in UTF-8 bytes (what Linux, macOS and Windows file systems allow). */
const MAX_NAME_BYTES = 255;
const MAX_PATH_CHARS = 1024;
// Control characters (C0 and DEL): a name holding one is unreadable in a listing and breaks shells.
// eslint-disable-next-line no-control-regex -- the point of the rule is to match control characters
const CONTROL = /[\u0000-\u001f\u007f]/;
// Windows (the desktop server): an 8.3 short name of `.git` (GIT~1) and the reserved device names (CON, aux.txt…).
const SHORT_GIT = /^git~\d+$/i;
const DEVICE = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(\..*)?$/i;
/** Whether names that differ only in case are one entry (macOS and Windows file systems, by default). */
const CASE_INSENSITIVE = process.platform === 'darwin' || process.platform === 'win32';

/**
 * One folder entry's name, checked for every file system the server runs on. Windows strips trailing dots and
 * spaces (`.git.` IS `.git`) and reads `:` as a stream (`.git::$INDEX_ALLOCATION`), so both are refused everywhere.
 */
function checkName(name: string): void {
  if (CONTROL.test(name)) throw validation('A name can’t contain control characters.');
  if (Buffer.byteLength(name, 'utf8') > MAX_NAME_BYTES) throw validation('A name is longer than 255 bytes.');
  if (treeAddSeams.mutant !== 'windowsNames') {
    if (name.includes(':')) throw validation('A name can’t contain “:”.');
    if (/[. ]$/.test(name)) throw validation('A name can’t end with a dot or a space.');
    if (DEVICE.test(name)) throw validation(`${name} is a name Windows reserves for a device.`);
  }
  if (treeAddSeams.mutant === 'skipProtected') return;
  const bare = name.replace(/[. ]+$/, '').toLowerCase();
  if (bare === '.git' || SHORT_GIT.test(name)) {
    throw new HttpError('forbidden', 'The file tree does not add anything inside .git.');
  }
}

/** A tool failure as the API error it is (`outside_root` and `protected_path` are `forbidden`). */
function apiError(error: unknown): never {
  if (error instanceof ToolFailure) throw new HttpError(TOOL_ERROR_TO_API[error.error.code], error.error.message);
  throw error;
}

/**
 * `raw` as a root-relative path the tree may add: inside the project, every name a plain one, not `.git` at any
 * depth, not protected. Throws `validation` (a bad name) or `forbidden` (outside the project, protected).
 */
export function entryPath(project: OpenProject, raw: string): string {
  if (raw.length > MAX_PATH_CHARS) throw validation('The path is too long.');
  if (raw.includes('\\')) throw validation('A name can’t contain “\\”.');
  let rel: string;
  try {
    rel = normalizeRelative(raw);
  } catch (error) {
    apiError(error);
  }
  if (rel === '.') throw validation('Give the new file or folder a name.');
  for (const name of rel.split('/')) checkName(name);
  if (treeAddSeams.mutant !== 'skipProtected' && isProtectedHere(project.settings.protectedPaths, rel)) {
    throw new HttpError('forbidden', `${rel} is a protected path of this project (its settings).`);
  }
  return rel;
}

/** The project's protected globs, matched without case where the file system has none (`Secrets/key` IS `secrets/key`). */
export function isProtectedHere(globs: readonly string[], rel: string, caseInsensitive = CASE_INSENSITIVE): boolean {
  if (new ProtectedPaths(globs).isProtected(rel)) return true;
  if (!caseInsensitive) return false;
  return new ProtectedPaths(globs.map((glob) => glob.toLowerCase())).isProtected(rel.toLowerCase());
}

/** The absolute folder `relDir` (made when missing), resolved through the tool host's confinement. */
async function folderOf(fs: NodeFs, project: OpenProject, relDir: string): Promise<string> {
  if (treeAddSeams.mutant === 'skipConfinement') return path.join(project.dir, relDir);
  try {
    if (relDir !== '.') await fs.mkdir(relDir);
    return await fs.directory(relDir);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === 'EEXIST' || code === 'ENOTDIR') throw conflict('A file is in the way of that folder.');
    return apiError(error);
  }
}

/** What there is at `rel` (the entry itself, never what a link points to), or null. */
async function existing(fs: NodeFs, rel: string) {
  if (treeAddSeams.mutant === 'skipConfinement') {
    const info = await lstat(path.join(fs.root, rel)).catch(() => null);
    return info === null ? null : { kind: info.isDirectory() ? ('dir' as const) : ('file' as const), size: info.size };
  }
  try {
    return await fs.lstat(rel);
  } catch (error) {
    return apiError(error);
  }
}

/** Audits one addition (in the request's transaction: no entry for an addition that did not commit). */
async function audit(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  project: OpenProject,
  ip: string | null,
  details: Readonly<Record<string, string | number>>,
): Promise<void> {
  await services.hooks.recordAudit(db, {
    orgId: project.place.orgId ?? principal.org?.id ?? LOCAL_ORG_ID,
    action: 'project.filesAdded',
    actorId: principal.userId,
    actorName: principal.displayName,
    targetKind: 'project',
    targetId: project.id,
    targetLabel: project.name,
    ipAddress: ip,
    details,
  });
}

/** Runs `fn` in a short transaction of its own (the route's `ctx.tenant`): the rows, never file IO. */
export type Tenant = <T>(fn: (trx: Kysely<CoreTables>) => Promise<T>) => Promise<T>;

export async function createFolder(
  tenant: Tenant,
  services: AppServices,
  principal: Principal,
  project: OpenProject,
  body: CreateCodeFolderRequest,
  ip: string | null,
): Promise<CodeFolderCreated> {
  const rel = entryPath(project, body.path);
  const fs = await NodeFs.create(project.dir);
  if (treeAddSeams.mutant !== 'ignoreConflict' && (await existing(fs, rel)) !== null) {
    throw conflict(`Something named ${baseName(rel)} is already there.`);
  }
  await folderOf(fs, project, rel);
  await tenant((trx) => audit(trx, services, principal, project, ip, { path: rel, kind: 'folder', via: 'new' }));
  return { path: rel };
}

/** `name (2).ext`, `name (3).ext`, … : the first name free in `relDir`. */
async function freeName(fs: NodeFs, rel: string): Promise<string> {
  const dir = parentOf(rel);
  const name = baseName(rel);
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 2; n < 10_000; n += 1) {
    const candidate = joinRelative(dir, `${stem} (${String(n)})${ext}`);
    if ((await existing(fs, candidate)) === null) return candidate;
  }
  throw conflict('There is no free name left for a copy.');
}

/**
 * The caller's own finished upload that nothing else uses. "Nothing else uses it": no `attachment_refs` row (a Files
 * drive entry, a chat message, an import), not sent with a conversation, and in the caller's organisation, as
 * imports' `ownUploads` checks. Using it up would otherwise cascade the person's drive file or message attachment
 * away.
 *
 * `claim: false` only reads it (before any bytes move, so a refused upload is never copied). `claim: true` claims it,
 * in the placement's transaction: one UPDATE, so its row lock makes a second placement of the same upload find
 * nothing (one placement only). It turns the row into an expired pending upload owned by nobody, which the uploads
 * collection deletes (bytes, then row) after the transaction commits; a refusal rolls it back and the upload stays
 * usable. Mutants: `anyUpload` drops the owner check, `referencedUpload` the checks,
 * `keepUpload` reads without claiming.
 */
async function ownUpload(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  uploadId: string,
  claim: boolean,
) {
  if (!isUuid(uploadId)) throw validation('The upload id is not valid.');
  const orgId = principal.org?.id ?? null;
  if (orgId === null) throw validation('The upload is missing, unfinished, or not yours.');
  const now = services.now();
  const udb = uploadsDb(db);
  let found: { id: string; storage_key: string; size_bytes: string | number } | undefined;
  if (!claim || treeAddSeams.mutant === 'keepUpload') {
    let query = udb
      .selectFrom('attachments')
      .select(['id', 'storage_key', 'size_bytes'])
      .where('id', '=', uploadId)
      .where('status', '=', 'complete');
    if (treeAddSeams.mutant !== 'anyUpload') query = query.where('user_id', '=', principal.userId);
    if (treeAddSeams.mutant !== 'referencedUpload' && treeAddSeams.mutant !== 'keepUpload') {
      query = query
        .where('org_id', '=', orgId)
        .where('conversation_id', 'is', null)
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('attachment_refs as r')
                .select('r.owner_id')
                .whereRef('r.attachment_id', '=', 'attachments.id'),
            ),
          ),
        );
    }
    found = await query.executeTakeFirst();
  } else {
    let query = udb
      .updateTable('attachments')
      .set({ status: 'pending', user_id: null, multipart_id: null, expires_at: new Date(now.getTime() - 1000) })
      .where('id', '=', uploadId)
      .where('status', '=', 'complete');
    if (treeAddSeams.mutant !== 'anyUpload') query = query.where('user_id', '=', principal.userId);
    if (treeAddSeams.mutant !== 'referencedUpload') {
      query = query
        .where('org_id', '=', orgId)
        .where('conversation_id', 'is', null)
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('attachment_refs as r')
                .select('r.owner_id')
                .whereRef('r.attachment_id', '=', 'attachments.id'),
            ),
          ),
        );
    }
    found = await query.returning(['id', 'storage_key', 'size_bytes']).executeTakeFirst();
    // The uploads collection, queued in this transaction (an outbox: it runs only if the placement commits).
    if (found !== undefined) await scheduleGc(udb, new Date(now.getTime() + 60_000));
  }
  if (found === undefined) {
    throw validation('The upload is missing, unfinished, not yours, or already used elsewhere (Files, a chat).');
  }
  return { ...found, size: Number(found.size_bytes) };
}

/** Streams `source` into `abs` (a new file, refused if one appeared meanwhile), answering its size and etag. */
async function writeNew(abs: string, source: Readable): Promise<{ size: number; etag: string }> {
  const nofollow = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
  const handle = await open(abs, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | nofollow, 0o666).catch(
    (error: unknown) => {
      const code = (error as { code?: unknown }).code;
      if (code === 'EEXIST') throw conflict('A file with that name appeared meanwhile: try again.');
      if (code === 'ELOOP') throw new HttpError('forbidden', 'The name is a link.');
      if (code === 'ENAMETOOLONG') throw validation('The name is too long for this file system.');
      if (code === 'ENOTDIR') throw conflict('A file is in the way of that folder.');
      throw error;
    },
  );
  const hash = createHash('sha256');
  let size = 0;
  try {
    await pipeline(
      source,
      new Transform({
        transform(chunk: Buffer, _encoding, done) {
          hash.update(chunk);
          size += chunk.length;
          done(null, chunk);
        },
      }),
      handle.createWriteStream(),
    );
  } catch (error) {
    await unlink(abs).catch(() => undefined);
    throw error;
  } finally {
    await handle.close().catch(() => undefined);
  }
  return { size, etag: `sha256:${hash.digest('hex')}` };
}

/**
 * The copy that will replace the file `abs`, written beside it (renamed over it by `land` once the upload is claimed:
 * a failed copy or claim leaves the old file). The temporary name is short (a long original name still fits) and the
 * copy takes the old file's mode (a script stays executable).
 */
async function stageReplacement(abs: string, source: Readable): Promise<{ size: number; etag: string; temp: string }> {
  const mode = (await lstat(abs)).mode & 0o7777;
  const temp = path.join(path.dirname(abs), `.cc-upload-${randomUUID()}`);
  const written = await writeNew(temp, source);
  try {
    await chmod(temp, mode);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
  return { ...written, temp };
}

export async function placeUpload(
  tenant: Tenant,
  services: AppServices,
  principal: Principal,
  project: OpenProject,
  body: PlaceCodeUploadRequest,
  ip: string | null,
  /** Refuses a path that has an open shared copy (co-editing), like a save. */
  refuseShared: (rel: string) => void,
): Promise<CodeUploadPlaced> {
  const rel = entryPath(project, body.path);
  // Checked first (a refused upload is never copied); claimed only once its bytes are in place.
  const upload = await ownUpload(services.db, services, principal, body.uploadId, false);
  // The ONE upload limit (2026-12-20): what an admin set in Settings › Uploads and imports, else the server's
  // default; 0 is none. Read now, so a limit lowered after the upload began still holds.
  const { uploadMaxBytes } = await uploadLimitsOf(services);
  if (uploadMaxBytes > 0 && upload.size > uploadMaxBytes) {
    throw validation(
      `This file is larger than the upload limit (${String(uploadMaxBytes)} bytes). An admin can raise it in Settings › Projects & data › Uploads and imports.`,
    );
  }
  const fs = await NodeFs.create(project.dir);
  const choice: CodeUploadConflictChoice = body.onConflict ?? 'ask';
  const there = await existing(fs, rel);
  let target = rel;
  let outcome: CodeUploadPlaced['outcome'] = 'created';
  let oldSize = 0;
  if (there !== null) {
    // The mutant: a taken name is overwritten without asking (what `ask` exists to prevent).
    const asked = treeAddSeams.mutant === 'ignoreConflict' ? 'replace' : choice;
    if (asked === 'ask') throw conflict(`${baseName(rel)} is already there.`);
    if (asked === 'skip') {
      return { path: rel, outcome: 'skipped', size: there.size, etag: null };
    }
    if (asked === 'keepBoth') target = await freeName(fs, rel);
    else if (there.kind !== 'file') throw conflict(`${baseName(rel)} is a folder or a link: it can’t be replaced.`);
    else {
      outcome = 'replaced';
      oldSize = there.size;
    }
  }
  refuseShared(target);
  if (treeAddSeams.mutant !== 'skipLimit') {
    // The system handle, outside any transaction: with a limit set this walks the projects root.
    await assertFits(
      services.db,
      services.config,
      await projectsRoot(services),
      project.place,
      Math.max(0, upload.size - oldSize),
    );
  }
  const dir = await folderOf(fs, project, parentOf(target));
  const abs = path.join(dir, baseName(target));
  const bytes = await services.storage.get(upload.storage_key);
  const staged =
    outcome === 'replaced' ? await stageReplacement(abs, bytes) : { ...(await writeNew(abs, bytes)), temp: null };
  try {
    await tenant(async (trx) => {
      await ownUpload(trx, services, principal, body.uploadId, true);
      // The replacement lands only with the claim (a rename: no copy inside the transaction).
      // Synchronous: one rename, never a turn of the event loop while the claim holds the SQLite writer.
      if (staged.temp !== null) renameSync(staged.temp, abs);
      await audit(trx, services, principal, project, ip, {
        path: target,
        kind: 'file',
        via: 'upload',
        outcome,
        size: staged.size,
      });
    });
  } catch (error) {
    // Not placed (the upload was taken meanwhile, or the rows failed): its bytes come back out.
    await unlink(staged.temp ?? abs).catch(() => undefined);
    throw error;
  }
  return { path: target, outcome, size: staged.size, etag: staged.etag };
}

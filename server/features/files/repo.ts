/** The drive's table, the contract's FileEntry view, and the sort keys of a listing (src/api/contract/files.ts). */
import { sql, type Kysely } from 'kysely';
import type { FileEntry, FileSort, FolderRef } from '../../../src/api/contract/index.ts';
import type { ServerConfig } from '../../core/config.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { beginIfLazy } from '../../core/db/sqlite.ts';
import type { SortKey } from '../../core/db/paging.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import { signedUrl, type UploadsTables } from '../uploads/repo.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type FilesTables = {
  file_entries: {
    id: string;
    org_id: string;
    owner_id: string;
    parent_id: string | null;
    kind: 'folder' | 'file';
    name: string;
    attachment_id: string | null;
    created_at: Date;
    updated_at: Date;
  };
};

/**
 * The people a listing names (an entry's owner): the `users` columns both identities have (the auth module's table
 * in the old hosted build, the local identity's in local mode), so the drive imports neither.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type PeopleTables = {
  users: { id: string; email_normalized: string; display_name: string };
};

export type FilesDb = Kysely<CoreTables & PeopleTables & UploadsTables & FilesTables>;

export const filesDb = (db: Kysely<CoreTables>): FilesDb =>
  db.$extendTables<PeopleTables & UploadsTables & FilesTables>();

/** Owner kind of a file's attachment reference (uploads' attachment_refs). */
export const FILE_REF = 'file';

const RANK = sql<number>`(case when f.kind = 'folder' then 0 else 1 end)`;
const NAME = sql<string>`lower(f.name)`;
const SIZE = sql<string>`coalesce(a.size_bytes, 0)`;

/**
 * A listing's keys, in the collection's ascending order: the reverse of the display order (folders first, then
 * name A → Z, newest first, or largest first, then id).
 */
export function sortKeys(sort: FileSort): SortKey[] {
  const rank: SortKey = { ref: RANK, kind: 'int', desc: true };
  const name: SortKey = { ref: NAME, kind: 'text', desc: true };
  const id: SortKey = { ref: 'f.id', kind: 'uuid', desc: true };
  if (sort === 'updated') return [rank, { ref: 'f.updated_at', kind: 'timestamp' }, name, id];
  if (sort === 'size') return [rank, { ref: SIZE, kind: 'int' }, name, id];
  return [rank, name, id];
}

/** Entries with what their view needs (the attachment, the owner's name, a folder's item count, the sort keys). */
export function entries(db: FilesDb) {
  return db
    .selectFrom('file_entries as f')
    .leftJoin('attachments as a', 'a.id', 'f.attachment_id')
    .leftJoin('users as u', 'u.id', 'f.owner_id')
    .select((eb) => [
      'f.id',
      'f.kind',
      'f.name',
      'f.parent_id',
      'f.owner_id',
      'f.attachment_id',
      'f.created_at',
      'f.updated_at',
      'a.mime_type',
      'a.size_bytes',
      'a.width',
      'a.height',
      'u.display_name',
      eb
        .selectFrom('file_entries as c')
        .select((inner) => inner.fn.countAll<string>().as('n'))
        .whereRef('c.parent_id', '=', 'f.id')
        .as('item_count'),
      RANK.as('sort_rank'),
      NAME.as('sort_name'),
      SIZE.as('sort_size'),
    ]);
}

export type EntryRow = Awaited<ReturnType<ReturnType<typeof entries>['executeTakeFirstOrThrow']>>;

/** A row's position in the listing's order (`sortKeys`, same order). */
export function keyOf(sort: FileSort, row: EntryRow): (string | number | Date)[] {
  const tail = [row.sort_name, row.id];
  if (sort === 'updated') return [row.sort_rank, row.updated_at, ...tail];
  if (sort === 'size') return [row.sort_rank, Number(row.sort_size), ...tail];
  return [row.sort_rank, ...tail];
}

export function entryView(config: ServerConfig, row: EntryRow, now: Date): FileEntry {
  const file = row.kind === 'file';
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    parentId: row.parent_id,
    mimeType: file ? (row.mime_type ?? 'application/octet-stream') : null,
    sizeBytes: file ? Number(row.size_bytes ?? 0) : null,
    url: file && row.attachment_id !== null ? signedUrl(config, row.attachment_id, now) : null,
    width: file ? row.width : null,
    height: file ? row.height : null,
    itemCount: file ? null : Number(row.item_count ?? 0),
    ownerId: row.owner_id,
    ownerName: row.display_name ?? 'Former member',
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function entryOr404(db: FilesDb, id: string): Promise<EntryRow> {
  if (!isUuid(id)) throw notFound('The file');
  const row = await entries(db).where('f.id', '=', id).executeTakeFirst();
  if (row === undefined) throw notFound('The file');
  return row;
}

/** A folder to put things in: null (the top level) or an existing folder. */
export async function checkFolder(db: FilesDb, folderId: string | null): Promise<void> {
  if (folderId === null) return;
  if (!isUuid(folderId)) throw notFound('The folder');
  const row = await db.selectFrom('file_entries').select('kind').where('id', '=', folderId).executeTakeFirst();
  if (row === undefined) throw notFound('The folder');
  if (row.kind !== 'folder') throw validation('The parent is not a folder.');
}

/** From the top level down to the entry's parent. */
export async function ancestorsOf(db: FilesDb, parentId: string | null): Promise<FolderRef[]> {
  if (parentId === null) return [];
  const result = await sql<{ id: string; name: string; depth: number }>`
    with recursive up (id, name, parent_id, depth) as (
      select id, name, parent_id, 0 from file_entries where id = ${parentId}
      union all
      select f.id, f.name, f.parent_id, up.depth + 1 from file_entries f join up on f.id = up.parent_id
      where up.depth < 100
    )
    select id, name, depth from up order by depth desc`.execute(db);
  return result.rows.map((row) => ({ id: row.id, name: row.name }));
}

/** The entry and everything under it (a folder's whole subtree). */
export async function subtreeOf(db: FilesDb, id: string): Promise<{ id: string; attachment_id: string | null }[]> {
  const result = await sql<{ id: string; attachment_id: string | null }>`
    with recursive down (id, attachment_id) as (
      select id, attachment_id from file_entries where id = ${id}
      union all
      select f.id, f.attachment_id from file_entries f join down on f.parent_id = down.id
    )
    select id, attachment_id from down`.execute(db);
  return result.rows;
}

/**
 * Locks a folder's names for this transaction (two requests cannot both take one name): SQLite has one writer, so
 * taking it is the lock. A request's handle is lazy (its reads run on the read connections until its first write,
 * ../../core/db/sqlite.ts), so the write transaction begins HERE: the name check that follows reads inside it, and a
 * request that took the same name meanwhile has committed before it, or waits behind it.
 */
export function lockNames(db: FilesDb, _orgId: string, _folderId: string | null): Promise<void> {
  return beginIfLazy(db as unknown as Kysely<unknown>);
}

/** A clean name for `folderId`: not blank, not another entry's there (case-insensitive). */
export async function checkName(
  db: FilesDb,
  raw: string,
  folderId: string | null,
  except: string | null = null,
): Promise<string> {
  const name = raw.trim();
  if (name === '') throw validation('A name must not be blank.');
  if (name.length > 255) throw validation('Names can be up to 255 characters.');
  let query = db
    .selectFrom('file_entries')
    .select('id')
    .where(sql<boolean>`lower(name) = lower(${name})`)
    .where((eb) => (folderId === null ? eb('parent_id', 'is', null) : eb('parent_id', '=', folderId)));
  if (except !== null) query = query.where('id', '!=', except);
  if ((await query.executeTakeFirst()) !== undefined) {
    throw conflict('That name is already used in this folder.');
  }
  return name;
}

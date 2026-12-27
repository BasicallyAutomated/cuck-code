/**
 * Storage limits per organisation and per person (A1.5). Exactly two kinds of limit, the way the projects are owned:
 * an organisation project's bytes count toward its organisation, a personal project's toward its person, a
 * server-wide project's toward nobody.
 *
 *  - The limit: a `storage_limits` row a server admin set (`server.limits.manage`), else the server default
 *    (STORAGE_ORG_LIMIT_BYTES / STORAGE_PERSON_LIMIT_BYTES), else none.
 *  - Usage is MEASURED from the subject's folders (every regular file's size, symlinks not followed), never kept as a
 *    counter some writer could forget.
 *  - `assertFits` refuses at the byte: usage + the new bytes may equal the limit, one more is `quota_exceeded` with
 *    the numbers. It never deletes, and lowering a limit deletes nothing either: only new bytes are refused.
 */
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Kysely } from 'kysely';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { ServerConfig } from '../../core/config.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, HttpError, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import { subjectDir, subjectOf, type ProjectPlace, type StorageSubject } from './root.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type StorageTables = {
  storage_limits: {
    subject_kind: 'org' | 'person';
    subject_id: string;
    limit_bytes: number | null;
    set_by: string | null;
    set_at: Date;
  };
};

const storageDb = (db: Kysely<CoreTables>) => db.$extendTables<StorageTables>();

/**
 * For the tests only: `slowDisk` runs once per measurement (a slow disk, to prove no request transaction waits on a
 * walk); `walks` counts measurements (to prove an unlimited subject is never walked). Never set outside them.
 */
export const limitSeams: { slowDisk: (() => Promise<void>) | undefined; walks: number } = {
  slowDisk: undefined,
  walks: 0,
};

/**
 * Bytes under `dir`: regular files only, symlinks never followed (a link out of the root counts nothing). It reads
 * every entry (2026-11-25, apphost: 152k files, 22 s), so it never runs inside a request transaction: SQLite has one
 * connection, and every other request would wait behind the walk (`assertFits`).
 */
export async function bytesUnder(dir: string): Promise<number> {
  limitSeams.walks += 1;
  if (limitSeams.slowDisk !== undefined) await limitSeams.slowDisk();
  let total = 0;
  const queue = [dir];
  while (queue.length > 0) {
    const current = queue.pop() ?? dir;
    const entries = await readdir(current, { withFileTypes: true }).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (entry.isFile()) total += (await lstat(full)).size;
    }
  }
  return total;
}

/** The subject's limit in bytes (null: none). */
export async function limitOf(
  db: Kysely<CoreTables>,
  config: Pick<ServerConfig, 'STORAGE_ORG_LIMIT_BYTES' | 'STORAGE_PERSON_LIMIT_BYTES'>,
  subject: NonNullable<StorageSubject>,
): Promise<number | null> {
  const row = await storageDb(db)
    .selectFrom('storage_limits')
    .select('limit_bytes')
    .where('subject_kind', '=', subject.kind)
    .where('subject_id', '=', subject.id)
    .executeTakeFirst();
  if (row !== undefined) return row.limit_bytes;
  return (subject.kind === 'org' ? config.STORAGE_ORG_LIMIT_BYTES : config.STORAGE_PERSON_LIMIT_BYTES) ?? null;
}

export interface StorageUsage {
  readonly subject: StorageSubject;
  readonly usedBytes: number;
  readonly limitBytes: number | null;
}

export async function usageOf(
  db: Kysely<CoreTables>,
  config: Pick<ServerConfig, 'STORAGE_ORG_LIMIT_BYTES' | 'STORAGE_PERSON_LIMIT_BYTES'>,
  root: string,
  subject: StorageSubject,
): Promise<StorageUsage> {
  if (subject === null) return { subject, usedBytes: 0, limitBytes: null };
  return {
    subject,
    usedBytes: await bytesUnder(subjectDir(root, subject)),
    limitBytes: await limitOf(db, config, subject),
  };
}

/**
 * Refuses `addBytes` new bytes in the project when they would take its subject past its limit (`quota_exceeded`,
 * the numbers in the message). Call it before writing; it changes nothing. The limit is read first, and a subject
 * with none is never measured (the walk reads the whole projects root). Call it OUTSIDE any request transaction
 * (`db` the system handle): with a limit it walks the folders, and on SQLite a transaction held through the walk
 * holds the one connection (2026-11-25: a 287-byte upload placed into a project waited 22 s and the engine stopped
 * answering).
 */
export async function assertFits(
  db: Kysely<CoreTables>,
  config: Pick<ServerConfig, 'STORAGE_ORG_LIMIT_BYTES' | 'STORAGE_PERSON_LIMIT_BYTES'>,
  root: string,
  place: ProjectPlace,
  addBytes: number,
): Promise<void> {
  if (!Number.isSafeInteger(addBytes) || addBytes < 0) throw validation('A size must be a whole number of bytes.');
  const subject = subjectOf(place);
  if (subject === null) return;
  const limitBytes = await limitOf(db, config, subject);
  if (limitBytes === null) return;
  const usedBytes = await bytesUnder(subjectDir(root, subject));
  if (usedBytes + addBytes > limitBytes) {
    const whose = subject.kind === 'org' ? "the organisation's" : 'your';
    throw new HttpError(
      'quota_exceeded',
      `This would take ${whose} project storage to ${String(usedBytes + addBytes)} bytes; the limit is ${String(limitBytes)}.`,
    );
  }
}

/** Sets (or, with `undefined`, clears back to the default) a subject's limit (only an admin of this app sets one). */
export async function setLimit(
  db: Kysely<CoreTables>,
  actor: Principal,
  subject: NonNullable<StorageSubject>,
  limitBytes: number | null | undefined,
  now: Date,
): Promise<void> {
  if (!isServerAdmin(actor)) throw forbidden('Only an admin of this app sets storage limits.');
  if (!isUuid(subject.id)) throw validation('Not an organisation or a person.');
  if (limitBytes !== undefined && limitBytes !== null && (!Number.isSafeInteger(limitBytes) || limitBytes < 1)) {
    throw validation('A limit is a positive whole number of bytes, or none.');
  }
  const table = storageDb(db);
  if (limitBytes === undefined) {
    await table
      .deleteFrom('storage_limits')
      .where('subject_kind', '=', subject.kind)
      .where('subject_id', '=', subject.id)
      .execute();
    return;
  }
  await table
    .insertInto('storage_limits')
    .values({
      subject_kind: subject.kind,
      subject_id: subject.id,
      limit_bytes: limitBytes,
      set_by: actor.userId,
      set_at: now,
    })
    .onConflict((oc) =>
      oc
        .columns(['subject_kind', 'subject_id'])
        .doUpdateSet({ limit_bytes: limitBytes, set_by: actor.userId, set_at: now }),
    )
    .execute();
}

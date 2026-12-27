/**
 * Copying files between the project and machines (2026-11-25): the engine `copy_files` runs (./copy-tool.ts), over two `FileHost`s that know nothing of
 * each other. The bytes stream through this app in chunks: read from the source, appended to a partial file on the
 * destination, the whole file's SHA-256 compared on both sides before the partial takes the file's name.
 *
 *  - **Resumable.** The destination holds `<file>.cuck-part` while a file is copied. The next copy of the same thing
 *    hashes the partial and the same many bytes of the source: equal, it goes on from there; else it starts again.
 *    A file already at the destination with the same size and hash is skipped ("already there"). So a copy cut off
 *    (Stop, a dropped worker, a machine that went to sleep) is resumed by asking for the same copy again.
 *  - **Verified.** A file is named only after its partial's hash equals the source's. A mismatch starts that file
 *    again once, then fails it (and the copy says which).
 *  - **Bounded.** At most COPY_MAX_FILES files and COPY_MAX_BYTES bytes in one call (the description says so); a bigger
 *    copy is several calls (each resumes where the last ended).
 *  - **Excludes** are names (a file or folder anywhere in the tree): `node_modules` always, `.git` unless kept.
 *
 * A host whose every call is a round trip (an AutoHUB agent's SSH) also takes a folder's files together (`receive`):
 * one manifest of SHA-256s checked in one call, the rest sent as one archive and named only once each matched. What
 * it does not settle (a file too big for it, a mismatch) is then copied one by one as above.
 *
 * A host's paths are relative to its own root (./copy-tool.ts picks the roots); the engine never joins them with
 * anything but `/`.
 */

/** One file of a listing, relative to the listed folder ('' when the listing was of a single file). */
export interface FileEntry {
  readonly path: string;
  readonly size: number;
  readonly executable: boolean;
}

export interface Listing {
  readonly kind: 'file' | 'dir';
  readonly files: readonly FileEntry[];
}

/** One file of a folder copy, as `FileHost.receive` takes it: its path relative to the destination folder. */
export interface BulkFile {
  readonly index: number;
  readonly path: string;
  readonly size: number;
  readonly executable: boolean;
  /** The source's SHA-256 (hex): the file is named only when the bytes that arrived hash to it. */
  readonly sha256: string;
}

/** How `receive` settled a file: already there (same size and hash), or written (from pieces an earlier copy left). */
export type BulkOutcome = 'already' | 'written' | 'resumed';

/** One side of a copy: the project's folder, or a folder on a machine (in a lease of its own). */
export interface FileHost {
  /** How the copy names it ("the project", a machine's display name). */
  readonly label: string;
  /** The most bytes one `read` or `append` carries. */
  readonly chunkBytes: number;
  /** What is at `path`: a file, a folder's files (recursively, `excludes` left out), or null when nothing is. */
  list(path: string, excludes: readonly string[], signal: AbortSignal): Promise<Listing | null>;
  /** A file's size, or null when it does not exist. */
  size(path: string, signal: AbortSignal): Promise<number | null>;
  /** A file's SHA-256 (hex), or that of its first `bytes` bytes; null when it does not exist. */
  sha256(path: string, signal: AbortSignal, bytes?: number): Promise<string | null>;
  read(path: string, offset: number, length: number, signal: AbortSignal): Promise<Uint8Array>;
  /** Appends to `path`, making its folders. */
  append(path: string, bytes: Uint8Array, signal: AbortSignal): Promise<void>;
  /** Makes `path` an empty file (its folders too). */
  truncate(path: string, signal: AbortSignal): Promise<void>;
  /** Renames `from` over `to` (its folders made), executable when asked. */
  commit(from: string, to: string, executable: boolean, signal: AbortSignal): Promise<void>;
  remove(path: string, signal: AbortSignal): Promise<void>;
  /**
   * A folder's files into `to` in a few calls (a road where each call is a round trip): which are already there, and
   * the rest sent together, each named only once its SHA-256 matched. `done` tells each file it settles as it does;
   * a file it never settles is copied one by one after. It never deletes anything at the destination.
   */
  receive?(
    to: string,
    files: readonly BulkFile[],
    io: {
      bytesOf(file: BulkFile): Promise<Uint8Array>;
      done(file: BulkFile, outcome: BulkOutcome): void;
    },
    signal: AbortSignal,
  ): Promise<void>;
  /** Ends what holds it open (the lease). */
  close(): Promise<void>;
}

/** The limits of one `copy_files` call. */
export const COPY_MAX_FILES = 10_000;
export const COPY_MAX_BYTES = 2 * 1024 * 1024 * 1024;
/** Always left out. */
export const ALWAYS_EXCLUDED = ['node_modules'] as const;
export const PART_SUFFIX = '.cuck-part';
/** How often one chunk is tried before the file fails (a worker that reconnects keeps the call). */
const CHUNK_TRIES = 3;
/** From this size a failure also names the better road. */
const BIG_FILE_BYTES = 8 * 1024 * 1024;

export interface CopyProgress {
  readonly files: number;
  readonly filesDone: number;
  readonly bytes: number;
  readonly bytesDone: number;
  readonly current: string | null;
}

export interface CopyOptions {
  readonly excludes?: readonly string[];
  /** Keep `.git` folders (default: left out). */
  readonly includeGit?: boolean;
  readonly signal: AbortSignal;
  readonly onProgress?: (progress: CopyProgress) => void;
  /** How long one file may take, by its size (default: DEFAULT_FILE_DEADLINE_MS); a file past it fails alone. */
  readonly fileDeadlineMs?: (size: number) => number;
}

/** A minute, plus the file's bytes at 32 KiB/s (a command-only road moves far less than a tool road). */
export const DEFAULT_FILE_DEADLINE_MS = (size: number): number => 60_000 + Math.ceil(size / 32768) * 1000;

/** What a failed big file tells the agent about the better road. */
export const BIG_FILE_HINT =
  'For big files git is the better road: push the branch (or a bundle) to the machine’s clone with run_on_machine and check it out there.';

export interface CopyReport {
  readonly kind: 'file' | 'dir';
  readonly files: number;
  readonly bytes: number;
  /** Bytes that crossed this app in this call (resumed and skipped files cross less). */
  readonly bytesSent: number;
  /** Already at the destination, same size and hash: left as it was. */
  readonly alreadyThere: number;
  /** Went on from a partial an earlier copy left. */
  readonly resumed: number;
  /** Every copied file's SHA-256 matched the source's. */
  readonly verified: boolean;
  readonly failed: readonly { readonly path: string; readonly error: string }[];
}

export class CopyRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CopyRefusal';
  }
}

const join = (base: string, rel: string): string =>
  rel === '' ? base : base === '' || base === '.' ? rel : `${base.replace(/\/+$/, '')}/${rel}`;

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Copies `from` on `source` AS `to` on `target` (a folder's contents land in `to`). */
export async function copyFiles(
  source: FileHost,
  from: string,
  target: FileHost,
  to: string,
  options: CopyOptions,
): Promise<CopyReport> {
  const { signal } = options;
  const excludes = [
    ...ALWAYS_EXCLUDED,
    ...(options.includeGit === true ? [] : ['.git']),
    ...(options.excludes ?? []),
  ].filter((name, index, all) => name !== '' && all.indexOf(name) === index);
  const listing = await source.list(from, excludes, signal);
  if (listing === null) throw new CopyRefusal(`Nothing is at ${from} on ${source.label}.`);
  const files = listing.files;
  const bytes = files.reduce((total, file) => total + file.size, 0);
  if (files.length > COPY_MAX_FILES)
    throw new CopyRefusal(
      `${String(files.length)} files is more than one copy takes (${String(COPY_MAX_FILES)}): copy its folders one by one, or exclude more.`,
    );
  if (bytes > COPY_MAX_BYTES)
    throw new CopyRefusal(
      `${String(Math.round(bytes / 2 ** 20))} MiB is more than one copy takes (2 GiB): copy its parts one by one.`,
    );
  const progress = { files: files.length, filesDone: 0, bytes, bytesDone: 0, current: null as string | null };
  const report = { bytesSent: 0, alreadyThere: 0, resumed: 0 };
  const failed: { path: string; error: string }[] = [];
  const chunk = Math.max(1, Math.min(source.chunkBytes, target.chunkBytes));
  const settled = new Set<number>();
  if (target.receive !== undefined && listing.kind === 'dir' && files.length > 1) {
    const bulk: BulkFile[] = [];
    for (const [index, file] of files.entries()) {
      signal.throwIfAborted();
      const want = await source.sha256(join(from, file.path), signal).catch(() => null);
      if (want !== null)
        bulk.push({ index, path: file.path, size: file.size, executable: file.executable, sha256: want });
    }
    try {
      await target.receive(
        to,
        bulk,
        {
          bytesOf: (one) => readWhole(source, join(from, one.path), one.size, signal),
          done(one, outcome) {
            if (settled.has(one.index)) return;
            settled.add(one.index);
            if (outcome === 'already') report.alreadyThere += 1;
            else report.bytesSent += one.size;
            if (outcome === 'resumed') report.resumed += 1;
            progress.filesDone += 1;
            progress.bytesDone += one.size;
            progress.current = one.path;
            options.onProgress?.({ ...progress });
          },
        },
        signal,
      );
    } catch (error) {
      // What it settled stays settled; the rest is copied one by one below.
      if (signal.aborted) throw error;
    }
  }
  // Big files last (listing order otherwise): a big one that stalls then costs only itself.
  const isBig = (index: number): boolean => (files[index]?.size ?? 0) >= BIG_FILE_BYTES;
  const order = [...files.keys()].sort((a, b) => Number(isBig(a)) - Number(isBig(b)) || a - b);
  const deadline = options.fileDeadlineMs ?? DEFAULT_FILE_DEADLINE_MS;
  for (const index of order) {
    const file = files[index];
    if (file === undefined || settled.has(index)) continue;
    signal.throwIfAborted();
    const src = join(from, file.path);
    const dest = join(to, file.path);
    progress.current = file.path === '' ? from : file.path;
    options.onProgress?.({ ...progress });
    const own = new AbortController();
    const abortOwn = (): void => {
      own.abort(signal.reason);
    };
    signal.addEventListener('abort', abortOwn, { once: true });
    const limit = deadline(file.size);
    const stall = { timedOut: false };
    const timer = setTimeout(() => {
      stall.timedOut = true;
      own.abort(new Error('deadline'));
    }, limit);
    const where = { step: 'starting', through: 0 };
    try {
      const outcome = await copyOne(
        source,
        src,
        target,
        dest,
        file,
        chunk,
        own.signal,
        (sent) => {
          where.through += sent;
          report.bytesSent += sent;
          progress.bytesDone += sent;
          options.onProgress?.({ ...progress });
        },
        where,
      );
      if (outcome === 'already') {
        report.alreadyThere += 1;
        progress.bytesDone += file.size;
      } else if (outcome.resumedAt > 0) {
        report.resumed += 1;
        progress.bytesDone += outcome.resumedAt;
      }
    } catch (error) {
      if (signal.aborted) throw error;
      const why = stall.timedOut ? `no answer within ${String(Math.round(limit / 1000))} s` : errorText(error);
      failed.push({
        path: progress.current,
        error:
          `${stall.timedOut ? 'stalled' : 'failed'} while ${where.step}` +
          ` (${String(where.through)} of ${String(file.size)} bytes got through): ${why}` +
          (stall.timedOut || file.size >= BIG_FILE_BYTES ? `. ${BIG_FILE_HINT}` : ''),
      });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abortOwn);
    }
    progress.filesDone += 1;
    options.onProgress?.({ ...progress });
  }
  progress.current = null;
  options.onProgress?.({ ...progress });
  return {
    kind: listing.kind,
    files: files.length,
    bytes,
    ...report,
    verified: failed.length === 0,
    failed,
  };
}

/** A whole (small) file from `source`, in its chunks. */
async function readWhole(source: FileHost, path: string, size: number, signal: AbortSignal): Promise<Uint8Array> {
  const whole = new Uint8Array(size);
  for (let offset = 0; offset < size;) {
    const length = Math.min(Math.max(1, source.chunkBytes), size - offset);
    const bytes = await source.read(path, offset, length, signal);
    if (bytes.length !== length) throw new Error(`read ${String(bytes.length)} of ${String(length)} bytes`);
    whole.set(bytes, offset);
    offset += length;
  }
  return whole;
}

/** One file: skipped when already there, else resumed or started, then verified and named. */
async function copyOne(
  source: FileHost,
  src: string,
  target: FileHost,
  dest: string,
  file: FileEntry,
  chunk: number,
  signal: AbortSignal,
  sent: (bytes: number) => void,
  where: { step: string; through: number },
): Promise<'already' | { readonly resumedAt: number }> {
  where.step = 'hashing the source';
  const want = await source.sha256(src, signal);
  if (want === null) throw new Error('it went away while being copied');
  where.step = 'checking the destination';
  if ((await target.size(dest, signal)) === file.size && (await target.sha256(dest, signal)) === want) return 'already';
  const part = `${dest}${PART_SUFFIX}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    where.step = 'checking the partial';
    let offset = attempt === 0 ? await resumable(source, src, target, part, file.size, signal) : 0;
    const resumedAt = offset;
    where.through = offset;
    where.step = 'sending';
    if (offset === 0) await target.truncate(part, signal);
    try {
      while (offset < file.size) {
        signal.throwIfAborted();
        const length = Math.min(chunk, file.size - offset);
        const bytes = await source.read(src, offset, length, signal);
        if (bytes.length !== length) throw new Error(`read ${String(bytes.length)} of ${String(length)} bytes`);
        await appendChunk(target, part, bytes, offset, signal);
        offset += length;
        sent(length);
      }
    } catch (error) {
      // A chunk half-written by a failed append: the file starts again from nothing (once).
      if (error instanceof PartChanged && attempt === 0) continue;
      throw error;
    }
    where.step = 'checking the sent file';
    if ((await target.sha256(part, signal)) === want) {
      where.step = 'naming the file';
      await target.commit(part, dest, file.executable, signal);
      return { resumedAt };
    }
    // A partial that does not hash to the source's: started once more from nothing, then failed.
  }
  await target.remove(part, signal).catch(() => undefined);
  throw new Error('its SHA-256 at the destination did not match the source’s');
}

class PartChanged extends Error {
  constructor() {
    super('the partial file changed under the copy');
  }
}

/** How far a partial an earlier copy left can be trusted: its length when its hash equals the source's prefix. */
async function resumable(
  source: FileHost,
  src: string,
  target: FileHost,
  part: string,
  size: number,
  signal: AbortSignal,
): Promise<number> {
  const have = await target.size(part, signal);
  if (have === null || have === 0 || have > size) return 0;
  const [mine, theirs] = await Promise.all([target.sha256(part, signal), source.sha256(src, signal, have)]);
  return mine !== null && mine === theirs ? have : 0;
}

/**
 * Appends one chunk, tried again when it fails (a worker that dropped and came back). A failed append may have
 * written part of the chunk: the partial's size says how much, and only a partial at exactly `offset` is appended to.
 */
async function appendChunk(
  target: FileHost,
  part: string,
  bytes: Uint8Array,
  offset: number,
  signal: AbortSignal,
): Promise<void> {
  let last: unknown;
  for (let attempt = 0; attempt < CHUNK_TRIES; attempt += 1) {
    signal.throwIfAborted();
    try {
      if (attempt > 0) {
        const have = await target.size(part, signal);
        if (have === offset + bytes.length) return;
        if (have !== offset) throw new PartChanged();
      }
      await target.append(part, bytes, signal);
      return;
    } catch (error) {
      last = error;
      if (signal.aborted || error instanceof PartChanged) throw error;
    }
  }
  throw last instanceof Error ? last : new Error(errorText(last));
}

/** The progress line the command card shows. */
export function progressLine(progress: CopyProgress): string {
  const mib = (bytes: number): string => (bytes / 2 ** 20).toFixed(bytes < 10 * 2 ** 20 ? 1 : 0);
  const share = progress.bytes === 0 ? 100 : Math.floor((progress.bytesDone / progress.bytes) * 100);
  return (
    `${String(progress.filesDone)}/${String(progress.files)} files, ${mib(progress.bytesDone)} of ${mib(progress.bytes)} MiB (${String(share)}%)` +
    (progress.current === null ? '' : `: ${progress.current}`)
  );
}

/**
 * Safe unzip for legacy project import (A2d.2; DESIGN.md § Legacy project import, pipeline step 1). The archive is a
 * file someone uploaded, so every claim in it is hostile until checked:
 *
 *  - An entry whose name escapes the folder (absolute, a drive letter, a `..` segment, a backslash, a NUL) refuses the
 *    WHOLE archive: one bad name means the archive was made to hurt, and half a project is worse than none.
 *  - A symlink entry (Unix mode S_IFLNK in the external attributes) is SKIPPED, never created (2026-12-11: a
 *    project's `target` link refused his whole import): nothing points anywhere, and no later entry can be written
 *    "through" a link that does not exist (the classic zip-slip needs the link on disk).
 *  - Caps: the number of entries, the total uncompressed size, and the compression ratio (total, and per entry once it
 *    is past 1 MiB). The declared sizes are checked before anything is written, and the inflater is stopped the moment
 *    an entry produces more than it declared, so a lying header cannot get past the caps either.
 *  - Encrypted entries, methods other than stored and deflate, and a second entry of a name already taken (case
 *    ignored: the folder may be on a case-blind disk) are skipped too; the rest of the archive comes in. Skipped
 *    entries are counted with the import's skipped files.
 *
 * Reading is random-access on a file on disk (the upload is streamed there first), inflating streams straight to the
 * destination, so memory stays flat whatever the archive's size. ZIP64 is supported (big projects need it).
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { Transform, type TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createInflateRaw } from 'node:zlib';
import { ImportRefusal } from './refusal.ts';
import { safeRelative } from './paths.ts';

export interface ZipLimits {
  /** Most entries (files and folders). */
  readonly maxEntries: number;
  /** Most uncompressed bytes in total. */
  readonly maxBytes: number;
  /** Largest uncompressed : compressed ratio (whole archive; each entry past 1 MiB). */
  readonly maxRatio: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = { maxEntries: 200_000, maxBytes: 8 * 1024 ** 3, maxRatio: 100 };

/**
 * An import's archive caps from its budget: as many bytes as it may stage, and twice its files in entries (folders
 * are entries too, and ignored files are counted before the ignore lists drop them). The ratio cap stays 100.
 */
export function zipLimitsFor(budget: { readonly maxFiles: number; readonly maxBytes: number }): ZipLimits {
  return { maxEntries: budget.maxFiles * 2, maxBytes: budget.maxBytes, maxRatio: DEFAULT_ZIP_LIMITS.maxRatio };
}

export interface ZipEntry {
  readonly name: string;
  readonly directory: boolean;
  readonly method: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localHeaderOffset: number;
  readonly unixMode: number | null;
  readonly encrypted: boolean;
}

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const S_IFREG = 0o100000;

/** An entry made on Unix as a regular file with its owner's execute bit (a script): it lands executable. */
export function entryExecutable(unixMode: number | null): boolean {
  return unixMode !== null && (unixMode & S_IFMT) === S_IFREG && (unixMode & 0o100) !== 0;
}
const MIB = 1024 * 1024;

async function readAt(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
}

const u64 = (buffer: Buffer, at: number): number => {
  const value = buffer.readBigUInt64LE(at);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new ImportRefusal('unsafe_archive', 'The archive is malformed.');
  return Number(value);
};

/** The central directory's place: its offset, size and entry count (ZIP64 when the classic fields overflow). */
async function findDirectory(file: FileHandle, fileSize: number) {
  const tailLength = Math.min(fileSize, 22 + 0xffff);
  const tail = await readAt(file, fileSize - tailLength, tailLength);
  let at = -1;
  for (let index = tail.length - 22; index >= 0; index--) {
    if (tail.readUInt32LE(index) === EOCD) {
      at = index;
      break;
    }
  }
  if (at < 0) throw new ImportRefusal('unsafe_archive', 'That file is not a zip archive.');
  let count = tail.readUInt16LE(at + 10);
  let size = tail.readUInt32LE(at + 12);
  let offset = tail.readUInt32LE(at + 16);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
    const locatorAt = at - 20;
    if (locatorAt < 0 || tail.readUInt32LE(locatorAt) !== ZIP64_LOCATOR) {
      throw new ImportRefusal('unsafe_archive', 'The archive is malformed.');
    }
    const record = await readAt(file, u64(tail, locatorAt + 8), 56);
    if (record.length < 56 || record.readUInt32LE(0) !== ZIP64_EOCD) {
      throw new ImportRefusal('unsafe_archive', 'The archive is malformed.');
    }
    count = u64(record, 32);
    size = u64(record, 40);
    offset = u64(record, 48);
  }
  if (offset + size > fileSize) throw new ImportRefusal('unsafe_archive', 'The archive is truncated.');
  return { count, size, offset };
}

/** Lists the entries from the central directory (nothing is extracted). Throws on a malformed directory. */
export async function readZipEntries(zipPath: string, limits: ZipLimits = DEFAULT_ZIP_LIMITS): Promise<ZipEntry[]> {
  const file = await open(zipPath, 'r');
  try {
    const { size: fileSize } = await file.stat();
    const directory = await findDirectory(file, fileSize);
    if (directory.count > limits.maxEntries) {
      throw new ImportRefusal(
        'archive_too_large',
        `The archive has ${String(directory.count)} entries; the most is ${String(limits.maxEntries)}.`,
      );
    }
    const data = await readAt(file, directory.offset, directory.size);
    const entries: ZipEntry[] = [];
    let at = 0;
    for (let index = 0; index < directory.count; index++) {
      if (at + 46 > data.length || data.readUInt32LE(at) !== CENTRAL) {
        throw new ImportRefusal('unsafe_archive', 'The archive is malformed.');
      }
      const madeBy = data.readUInt16LE(at + 4) >> 8;
      const flags = data.readUInt16LE(at + 8);
      const method = data.readUInt16LE(at + 10);
      let compressedSize = data.readUInt32LE(at + 20);
      let size = data.readUInt32LE(at + 24);
      const nameLength = data.readUInt16LE(at + 28);
      const extraLength = data.readUInt16LE(at + 30);
      const commentLength = data.readUInt16LE(at + 32);
      const external = data.readUInt32LE(at + 38);
      let localHeaderOffset = data.readUInt32LE(at + 42);
      const nameBytes = data.subarray(at + 46, at + 46 + nameLength);
      const extra = data.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength);
      // ZIP64 extended information: only the fields whose classic value overflowed are present, in this order.
      for (let x = 0; x + 4 <= extra.length;) {
        const id = extra.readUInt16LE(x);
        const length = extra.readUInt16LE(x + 2);
        if (id === 0x0001) {
          let field = x + 4;
          const next = () => {
            const value = u64(extra, field);
            field += 8;
            return value;
          };
          if (size === 0xffffffff) size = next();
          if (compressedSize === 0xffffffff) compressedSize = next();
          if (localHeaderOffset === 0xffffffff) localHeaderOffset = next();
        }
        x += 4 + length;
      }
      const name = nameBytes.toString((flags & 0x0800) !== 0 ? 'utf8' : 'latin1');
      const unixMode = madeBy === 3 ? (external >>> 16) & 0xffff : null;
      entries.push({
        name,
        directory: name.endsWith('/'),
        method,
        compressedSize,
        size,
        localHeaderOffset,
        unixMode,
        encrypted: (flags & 0x0001) !== 0,
      });
      at += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } finally {
    await file.close();
  }
}

/** What checking an archive decided, before any byte is written: its entries with their safe relative paths. */
export interface ZipPlan {
  readonly entries: readonly (ZipEntry & { readonly relative: string })[];
  /** Entries left out (a link, an encrypted entry, an unknown compression, a name already taken), and why. */
  readonly skipped: readonly { readonly name: string; readonly why: string }[];
  readonly totalBytes: number;
  readonly archiveBytes: number;
}

/** Applies every rule above to the listed entries; throws an ImportRefusal naming the first entry that breaks one. */
export function planZip(entries: readonly ZipEntry[], archiveBytes: number, limits: ZipLimits): ZipPlan {
  const seen = new Set<string>();
  const planned: (ZipEntry & { readonly relative: string })[] = [];
  const skipped: { name: string; why: string }[] = [];
  let totalBytes = 0;
  for (const entry of entries) {
    const shown = entry.name.slice(0, 200);
    const relative = safeRelative(entry.name.replace(/\/+$/, ''));
    if (relative === null) {
      throw new ImportRefusal('unsafe_archive', `The archive entry "${shown}" would land outside the project folder.`);
    }
    if (entry.unixMode !== null && (entry.unixMode & S_IFMT) === S_IFLNK) {
      skipped.push({ name: shown, why: 'a symbolic link' });
      continue;
    }
    if (entry.encrypted) {
      skipped.push({ name: shown, why: 'encrypted' });
      continue;
    }
    if (!entry.directory && entry.method !== 0 && entry.method !== 8) {
      skipped.push({ name: shown, why: 'an unsupported compression' });
      continue;
    }
    const key = relative.toLowerCase();
    if (seen.has(key)) {
      // A folder named twice is the same folder; a second file of a taken name is left out.
      if (!entry.directory) skipped.push({ name: shown, why: 'a name already in the archive' });
      continue;
    }
    seen.add(key);
    if (entry.directory) {
      planned.push({ ...entry, relative });
      continue;
    }
    if (entry.size > MIB && entry.size > entry.compressedSize * limits.maxRatio) {
      throw new ImportRefusal(
        'archive_bomb',
        `The archive entry "${shown}" expands more than ${String(limits.maxRatio)} times: refused as a zip bomb.`,
      );
    }
    totalBytes += entry.size;
    if (totalBytes > limits.maxBytes) {
      throw new ImportRefusal(
        'archive_too_large',
        `The archive expands past ${String(limits.maxBytes)} bytes, the most an import may unpack.`,
      );
    }
    planned.push({ ...entry, relative });
  }
  if (totalBytes > MIB && totalBytes > Math.max(archiveBytes, 1) * limits.maxRatio) {
    throw new ImportRefusal(
      'archive_bomb',
      `The archive expands ${String(Math.round(totalBytes / Math.max(archiveBytes, 1)))} times its size: refused as a zip bomb.`,
    );
  }
  return { entries: planned, skipped, totalBytes, archiveBytes };
}

/** Counts what passes and stops the stream past `limit` (a header that lied about the entry's size). */
class ByteCap extends Transform {
  private seen = 0;
  private readonly limit: number;
  private readonly name: string;
  constructor(limit: number, name: string) {
    super();
    this.limit = limit;
    this.name = name;
  }
  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    this.seen += chunk.length;
    if (this.seen > this.limit) {
      callback(new ImportRefusal('archive_bomb', `The archive entry "${this.name}" is larger than it declares.`));
      return;
    }
    callback(null, chunk);
  }
  get total(): number {
    return this.seen;
  }
}

/**
 * Extracts a checked archive into `destination` (an empty folder the caller owns). `keep` decides per relative path
 * whether a file is written at all (the ignore list: a skipped entry is never inflated). Files are created with
 * `wx`, so nothing is ever written through something that already exists there.
 */
export async function extractZip(
  zipPath: string,
  destination: string,
  limits: ZipLimits,
  keep: (relative: string) => boolean = () => true,
  onFile?: (relative: string, bytes: number) => void,
): Promise<{ readonly files: number; readonly bytes: number; readonly skipped: number }> {
  const file = await open(zipPath, 'r');
  let archiveBytes: number;
  try {
    archiveBytes = (await file.stat()).size;
  } finally {
    await file.close();
  }
  const plan = planZip(await readZipEntries(zipPath, limits), archiveBytes, limits);
  const handle = await open(zipPath, 'r');
  let files = 0;
  let bytes = 0;
  // What the plan left out counts with what the caller's `keep` leaves out.
  let skipped = plan.skipped.length;
  try {
    for (const entry of plan.entries) {
      const target = path.join(destination, entry.relative);
      if (entry.directory) {
        await mkdir(target, { recursive: true });
        continue;
      }
      if (!keep(entry.relative)) {
        skipped++;
        continue;
      }
      const header = await readAt(handle, entry.localHeaderOffset, 30);
      if (header.length < 30 || header.readUInt32LE(0) !== LOCAL) {
        throw new ImportRefusal('unsafe_archive', 'The archive is malformed.');
      }
      const start = entry.localHeaderOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
      await mkdir(path.dirname(target), { recursive: true });
      const cap = new ByteCap(entry.size, entry.name.slice(0, 200));
      const output = createWriteStream(target, { flags: 'wx', mode: entryExecutable(entry.unixMode) ? 0o700 : 0o600 });
      if (entry.compressedSize === 0) {
        output.end();
        await new Promise<void>((resolve, reject) => {
          output.on('finish', resolve).on('error', reject);
        });
      } else {
        const input = createReadStream(zipPath, { start, end: start + entry.compressedSize - 1 });
        if (entry.method === 0) await pipeline(input, cap, output);
        else await pipeline(input, createInflateRaw(), cap, output);
      }
      if (cap.total !== entry.size) {
        throw new ImportRefusal('unsafe_archive', `The archive entry "${entry.name.slice(0, 200)}" is damaged.`);
      }
      files++;
      bytes += cap.total;
      onFile?.(entry.relative, cap.total);
    }
  } finally {
    await handle.close();
  }
  return { files, bytes, skipped };
}

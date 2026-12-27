/**
 * A small zip writer (the reader is server/features/imports/zip.ts): entries written in order, names as UTF-8,
 * deflated unless asked otherwise, no timestamps (a bundle of the same files is the same bytes), no ZIP64 (so under
 * 4 GiB and 65,535 entries; larger refuses). The Claude Code transfer's export writes its bundle with it
 * (packages/cli/src/transfer), and the import tests' hostile archives (tests/unit/imports/fixtures.ts › makeZip) use
 * its `method` and `mode` to say what a hostile archive says.
 */
import { crc32, deflateRawSync } from 'node:zlib';

export const S_IFREG = 0o100000;

export interface ZipWriteEntry {
  readonly name: string;
  readonly data?: Buffer | string;
  /** Unix mode written in the external attributes (made by Unix); default a plain file, or a folder for `name/`. */
  readonly mode?: number;
  /** 0 stored, 8 deflated (default). */
  readonly method?: 0 | 8;
}

const MAX_ENTRIES = 0xffff;
const MAX_OFFSET = 0xffffffff;

export function writeZip(entries: readonly ZipWriteEntry[]): Buffer {
  if (entries.length > MAX_ENTRIES)
    throw new RangeError(`a zip without ZIP64 holds at most ${String(MAX_ENTRIES)} entries`);
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? '', 'utf8');
    const directory = entry.name.endsWith('/');
    const method = directory ? 0 : (entry.method ?? 8);
    const body = method === 8 ? deflateRawSync(raw) : raw;
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    const mode = entry.mode ?? (directory ? 0o040755 : S_IFREG | 0o644);
    central.writeUInt32LE(((mode & 0xffff) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
    if (offset > MAX_OFFSET) throw new RangeError('a zip without ZIP64 holds at most 4 GiB');
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

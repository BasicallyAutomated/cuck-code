/**
 * Zip archives without a dependency: reads named entries out of one (Node's Windows distribution ships as a .zip, and
 * the Linux builders have no unzip; stored and deflated entries only, no zip64, which is what nodejs.org publishes),
 * and writes one (the Windows download, scripts/release-portable.ts). Pure apart from zlib.
 */
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** The entries of `archive` whose names `wanted` lists, by name. A missing one is simply absent. */
export function zipEntries(archive: Buffer, wanted: readonly string[]): Map<string, Buffer> {
  const end = findEnd(archive);
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  const found = new Map<string, Buffer>();
  for (let index = 0; index < count; index += 1) {
    if (archive.readUInt32LE(at) !== CENTRAL) throw new Error('zip: bad central directory');
    const method = archive.readUInt16LE(at + 10);
    const compressed = archive.readUInt32LE(at + 20);
    const nameLength = archive.readUInt16LE(at + 28);
    const extraLength = archive.readUInt16LE(at + 30);
    const commentLength = archive.readUInt16LE(at + 32);
    const localAt = archive.readUInt32LE(at + 42);
    const name = archive.toString('utf8', at + 46, at + 46 + nameLength);
    if (wanted.includes(name)) found.set(name, readLocal(archive, localAt, method, compressed));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return found;
}

function findEnd(archive: Buffer): number {
  for (let at = archive.length - 22; at >= Math.max(0, archive.length - 65_557); at -= 1) {
    if (archive.readUInt32LE(at) === EOCD) return at;
  }
  throw new Error('zip: no end of central directory');
}

function readLocal(archive: Buffer, at: number, method: number, size: number): Buffer {
  if (archive.readUInt32LE(at) !== LOCAL) throw new Error('zip: bad local header');
  const start = at + 30 + archive.readUInt16LE(at + 26) + archive.readUInt16LE(at + 28);
  const data = archive.subarray(start, start + size);
  if (method === 0) return Buffer.from(data);
  if (method === 8) return inflateRawSync(data);
  throw new Error(`zip: unsupported method ${String(method)}`);
}

export interface ZipInput {
  readonly name: string;
  readonly data: Buffer;
}

/** A fixed time (1980-01-01, the format's first), so the same files make the same archive. */
const DOS_DATE = 0x0021;
/** The names are UTF-8. */
const UTF8 = 0x0800;

/** A zip of `entries`, each deflated (or stored when that is no smaller). No zip64: 65,535 files, 4 GB. */
export function zipOf(entries: readonly ZipInput[]): Buffer {
  if (entries.length > 0xffff) throw new Error(`zip: ${String(entries.length)} files need zip64`);
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const { name, data } of entries) {
    const deflated = deflateRawSync(data, { level: 9 });
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const encoded = Buffer.from(name, 'utf8');
    // The fields the local header and the central directory share, from "version needed" to the extra field's length.
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(UTF8, 2);
    shared.writeUInt16LE(stored ? 0 : 8, 4);
    shared.writeUInt16LE(DOS_DATE, 8);
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(body.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(encoded.length, 22);
    const local = Buffer.alloc(4);
    local.writeUInt32LE(LOCAL, 0);
    parts.push(local, shared, encoded, body);
    const head = Buffer.alloc(6);
    head.writeUInt32LE(CENTRAL, 0);
    head.writeUInt16LE(20, 4);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    directory.push(head, shared, tail, encoded);
    at += 30 + encoded.length + body.length;
  }
  const central = Buffer.concat(directory);
  if (at + central.length > 0xffffffff) throw new Error('zip: over 4 GB needs zip64');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, central, end]);
}

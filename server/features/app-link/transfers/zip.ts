/**
 * A built site as one zip (P.9): written here, read by the hub with its own safe reader (entries relative to the
 * site's root, `index.html` at the top). Stored or deflated, with the CRC-32 every reader checks; no ZIP64 (the hub
 * takes at most 512 MiB, and a site that big is refused before this runs). Paths are `/`-separated, never absolute.
 *
 * It is written to a FILE, entry by entry, each one streamed from its source through CRC-32 and deflate (never a whole
 * file, let alone the whole zip, in memory): the local header is written after its data, at the place kept for it, so
 * the zip is the plain kind every reader takes (no data descriptors). An entry that deflate does not shrink is written
 * again stored, over the same place.
 */
import { open, type FileHandle } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createDeflateRaw } from 'node:zlib';

/** One file of the site: read from `open()` (called again when the entry is rewritten stored). */
export interface ZipSource {
  readonly path: string;
  readonly open: () => Readable;
  /** Already compressed (an image, a font, an archive): stored without trying deflate. */
  readonly packed: boolean;
}

/** The zip would be over `maxBytes` (the caller refuses it as too large; nothing was sent). */
export class ZipOverLimit extends RangeError {
  readonly bytes: number;
  constructor(bytes: number, maxBytes: number) {
    super(`The zipped site is over ${String(maxBytes)} bytes.`);
    this.name = 'ZipOverLimit';
    this.bytes = bytes;
  }
}

const MAX_ENTRY = 0xfffffffe;

const safePath = (p: string) =>
  p !== '' && !p.startsWith('/') && !p.split('/').some((part) => part === '..' || part === '');

/** Streams one source into the file at `at`: its CRC-32, raw and written sizes. */
async function pump(
  fh: FileHandle,
  at: number,
  source: Readable,
  deflate: boolean,
): Promise<{ crc: number; raw: number; packed: number }> {
  let crc = 0;
  let raw = 0;
  let packed = 0;
  const tap = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      crc = crc32(chunk, crc);
      raw += chunk.byteLength;
      done(null, chunk);
    },
  });
  const sink = async (input: AsyncIterable<Buffer>): Promise<void> => {
    for await (const chunk of input) {
      await fh.write(chunk, 0, chunk.byteLength, at + packed);
      packed += chunk.byteLength;
    }
  };
  if (deflate) await pipeline(source, tap, createDeflateRaw({ level: 6 }), sink);
  else await pipeline(source, tap, sink);
  return { crc: crc >>> 0, raw, packed };
}

function header(
  signature: number,
  name: Buffer,
  fields: { method: number; crc: number; packed: number; raw: number; time: number; date: number; offset?: number },
): Buffer {
  const central = fields.offset !== undefined;
  const at = central ? 2 : 0; // the central header has "version made by" before the shared fields
  const out = Buffer.alloc((central ? 46 : 30) + name.byteLength);
  out.writeUInt32LE(signature, 0);
  if (central) out.writeUInt16LE(0x031e, 4); // made by Unix, 3.0
  out.writeUInt16LE(20, 4 + at);
  out.writeUInt16LE(0x0800, 6 + at); // UTF-8 names
  out.writeUInt16LE(fields.method, 8 + at);
  out.writeUInt16LE(fields.time, 10 + at);
  out.writeUInt16LE(fields.date, 12 + at);
  out.writeUInt32LE(fields.crc, 14 + at);
  out.writeUInt32LE(fields.packed, 18 + at);
  out.writeUInt32LE(fields.raw, 22 + at);
  out.writeUInt16LE(name.byteLength, 26 + at);
  if (central) {
    out.writeUInt32LE((0o100644 << 16) >>> 0, 38); // a regular file, rw-r--r--
    out.writeUInt32LE(fields.offset ?? 0, 42);
  }
  name.copy(out, central ? 46 : 30);
  return out;
}

/**
 * Writes `sources` as one zip at `target` (replacing it); answers its size. Throws `ZipOverLimit` as soon as it passes
 * `maxBytes`, and a RangeError on a path a zip cannot hold safely (the hub would refuse it anyway).
 */
export async function writeZipFile(
  sources: readonly ZipSource[],
  target: string,
  when: Date,
  maxBytes: number,
): Promise<number> {
  const time = ((when.getUTCHours() << 11) | (when.getUTCMinutes() << 5) | (when.getUTCSeconds() >> 1)) & 0xffff;
  const date =
    ((Math.max(0, when.getUTCFullYear() - 1980) << 9) | ((when.getUTCMonth() + 1) << 5) | when.getUTCDate()) & 0xffff;
  const fh = await open(target, 'w');
  try {
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const source of sources) {
      if (!safePath(source.path)) throw new RangeError(`not a safe zip path: ${source.path.slice(0, 80)}`);
      const name = Buffer.from(source.path, 'utf8');
      const dataAt = offset + 30 + name.byteLength;
      let method = source.packed ? 0 : 8;
      let entry = await pump(fh, dataAt, source.open(), method === 8);
      if (method === 8 && entry.packed >= entry.raw) {
        method = 0;
        entry = await pump(fh, dataAt, source.open(), false);
      }
      if (entry.raw > MAX_ENTRY) throw new RangeError('a file is too large for this zip');
      const fields = { method, crc: entry.crc, packed: entry.packed, raw: entry.raw, time, date };
      await fh.write(header(0x04034b50, name, fields), 0, 30 + name.byteLength, offset);
      centrals.push(header(0x02014b50, name, { ...fields, offset }));
      offset = dataAt + entry.packed;
      if (offset > maxBytes) throw new ZipOverLimit(offset, maxBytes);
    }
    const central = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(sources.length, 8);
    end.writeUInt16LE(sources.length, 10);
    end.writeUInt32LE(central.byteLength, 12);
    end.writeUInt32LE(offset, 16);
    await fh.write(central, 0, central.byteLength, offset);
    await fh.write(end, 0, end.byteLength, offset + central.byteLength);
    const size = offset + central.byteLength + end.byteLength;
    // A stored rewrite is shorter than the deflate it replaced: nothing of that may trail the zip.
    await fh.truncate(size);
    if (size > maxBytes) throw new ZipOverLimit(size, maxBytes);
    return size;
  } finally {
    await fh.close();
  }
}

/** A source over bytes already in memory (a rewritten page or stylesheet). */
export const bytesSource = (bytes: Uint8Array) => () => Readable.from([Buffer.from(bytes)]);

/**
 * Makes a page's root-absolute asset references relative to the page, so the site works under whatever path the hub
 * serves it at (`/api/plugins/cuck/p/<build>/…`): `src="/assets/a.js"` in `docs/guide.html` becomes
 * `src="../assets/a.js"`. A protocol-relative (`//cdn`) or full URL is left alone; so is anything inside a `<script>`.
 */
export function relativizeHtml(html: string, pagePath: string): string {
  const depth = pagePath.split('/').length - 1;
  const prefix = depth === 0 ? './' : '../'.repeat(depth);
  return html.replace(
    /(\s(?:src|href|poster|action)\s*=\s*)(["'])\/(?!\/)([^"']*)\2/gi,
    (_all, head: string, quote: string, rest: string) => `${head}${quote}${prefix}${rest}${quote}`,
  );
}

/** CSS `url(/x)` the same way, relative to the stylesheet. */
export function relativizeCss(css: string, filePath: string): string {
  const depth = filePath.split('/').length - 1;
  const prefix = depth === 0 ? './' : '../'.repeat(depth);
  return css.replace(
    /url\(\s*(["']?)\/(?!\/)([^"')]*)\1\s*\)/gi,
    (_all, quote: string, rest: string) => `url(${quote}${prefix}${rest}${quote})`,
  );
}

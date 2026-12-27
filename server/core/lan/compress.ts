/**
 * Compression for what the LAN gateway sends (P6): a phone on the network fetched the web app's three megabytes
 * uncompressed on every cold load, and every JSON answer too.
 *  - static files: a text asset (`.js`, `.css`, `.svg`, …) goes out as Brotli or gzip, whichever the browser takes.
 *    A precompressed sibling (`<file>.br` / `<file>.gz`, written by the build) is sent as it is; otherwise the file is
 *    compressed once and kept in memory (bounded), keyed by its path, size and modification time;
 *  - JSON answers from the engine over MIN_BYTES are compressed as they stream (never an event stream);
 *  - `Vary: Accept-Encoding` on everything compressible, so a cache never hands one encoding to the other browser.
 */
import { existsSync, readFileSync, statSync, type Stats } from 'node:fs';
import type { IncomingHttpHeaders } from 'node:http';
import type { Transform } from 'node:stream';
import { brotliCompress, constants, createBrotliCompress, createGzip, gzip } from 'node:zlib';

export type Encoding = 'br' | 'gzip';

/** Below this, compressing a JSON answer costs more than it saves. */
export const MIN_BYTES = 1_024;
/** The most compressed static bytes kept in memory. */
const CACHE_BYTES = 48 * 1024 * 1024;

/** The encoding to send: Brotli when the browser takes it, else gzip, else none (`q=0` refuses one). */
export function acceptedEncoding(header: IncomingHttpHeaders['accept-encoding']): Encoding | null {
  const value = (Array.isArray(header) ? header.join(',') : (header ?? '')).toLowerCase();
  const takes = (name: string): boolean =>
    value.split(',').some((token) => {
      const [coding = '', ...params] = token.trim().split(';');
      if (coding.trim() !== name) return false;
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      return q === undefined || Number(q.slice(2)) > 0;
    });
  if (takes('br')) return 'br';
  if (takes('gzip')) return 'gzip';
  return null;
}

/** Text types worth compressing (images other than SVG, fonts and media are compressed already). */
export function isCompressible(contentType: string): boolean {
  return /^(text\/|application\/(json|javascript|manifest\+json|xml|wasm)|image\/svg\+xml)/.test(contentType);
}

const cache = new Map<string, Buffer>();
let cachedBytes = 0;

function remember(key: string, body: Buffer): void {
  cache.set(key, body);
  cachedBytes += body.byteLength;
  // Oldest first: a Map iterates in insertion order.
  for (const [old, value] of cache) {
    if (cachedBytes <= CACHE_BYTES) break;
    cache.delete(old);
    cachedBytes -= value.byteLength;
  }
}

/** Compresses a buffer: Brotli at quality 9 (static files are compressed once), gzip at level 9. */
export function compressBuffer(body: Buffer, encoding: Encoding, quality = 9): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const done = (error: Error | null, out: Buffer) => {
      if (error) reject(error);
      else resolve(out);
    };
    if (encoding === 'br') {
      brotliCompress(
        body,
        {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: quality,
            [constants.BROTLI_PARAM_SIZE_HINT]: body.byteLength,
          },
        },
        done,
      );
    } else gzip(body, { level: 9 }, done);
  });
}

/**
 * A static file's compressed bytes: the build's precompressed sibling when it exists and is not older than the
 * file, else the file compressed once (cached). Null when compressing it gains nothing.
 */
export async function compressedFile(file: string, stats: Stats, encoding: Encoding): Promise<Buffer | null> {
  const sibling = `${file}.${encoding === 'br' ? 'br' : 'gz'}`;
  if (existsSync(sibling) && statSync(sibling).mtimeMs >= stats.mtimeMs) return readFileSync(sibling);
  const key = `${encoding}:${file}:${String(stats.size)}:${String(stats.mtimeMs)}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit.byteLength === 0 ? null : hit;
  const raw = readFileSync(file);
  const out = await compressBuffer(raw, encoding);
  // Kept as an empty buffer when it does not shrink: the next request sends the file as it is without trying again.
  const worth = out.byteLength < raw.byteLength * 0.95;
  remember(key, worth ? out : Buffer.alloc(0));
  return worth ? out : null;
}

/** A streaming compressor for an engine answer (fast settings: it runs per request). */
export function compressStream(encoding: Encoding): Transform {
  return encoding === 'br'
    ? createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 4 } })
    : createGzip({ level: 6 });
}

/** Whether an engine answer should be compressed on its way: JSON (not a stream), not encoded yet, over MIN_BYTES. */
export function shouldCompressAnswer(headers: IncomingHttpHeaders): boolean {
  if (headers['content-encoding'] !== undefined) return false;
  if (!/^application\/json\b/i.test(headers['content-type'] ?? '')) return false;
  const length = headers['content-length'];
  return length === undefined || Number(length) > MIN_BYTES;
}

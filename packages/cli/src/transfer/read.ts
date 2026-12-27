/**
 * Reading Claude Code's folder for the transfer export, read only: nothing here opens a file for writing, follows a
 * link out of the folder it was given, or loads a transcript whole (one can be over 400 MB; it is read from the end in
 * chunks, line by line).
 */
import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';

/** Bytes read past a bound so a secret straddling it is still redacted before the text is cut. */
export const REDACT_MARGIN = 64 * 1024;
const BACKWARD_CHUNK = 1024 * 1024;

export interface FileFacts {
  readonly size: number;
  readonly mtimeMs: number;
}

/** A plain file's size and time (null for a missing path, a folder or a link). */
export async function fileFacts(absolute: string): Promise<FileFacts | null> {
  const stat = await lstat(absolute).catch(() => null);
  return stat?.isFile() === true ? { size: stat.size, mtimeMs: stat.mtimeMs } : null;
}

export async function isFolder(absolute: string): Promise<boolean> {
  const stat = await lstat(absolute).catch(() => null);
  return stat?.isDirectory() === true;
}

/** A folder's entries by name (files and folders only, no links), sorted; empty when it is missing. */
export async function entries(absolute: string): Promise<{ readonly files: string[]; readonly folders: string[] }> {
  const found = await readdir(absolute, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  const folders: string[] = [];
  for (const entry of found) {
    if (entry.isFile()) files.push(entry.name);
    else if (entry.isDirectory()) folders.push(entry.name);
  }
  const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return { files: files.sort(order), folders: folders.sort(order) };
}

/** The first `limit` bytes of a file as text (never following a link), and the file's whole size. */
export async function readHead(
  absolute: string,
  limit: number,
): Promise<{ readonly text: string; readonly size: number }> {
  const handle = await open(absolute, 'r');
  try {
    const size = (await handle.stat()).size;
    const length = Math.min(size, limit);
    const buffer = Buffer.alloc(length);
    let done = 0;
    while (done < length) {
      const { bytesRead } = await handle.read(buffer, done, length - done, done);
      if (bytesRead === 0) break;
      done += bytesRead;
    }
    return { text: buffer.subarray(0, done).toString('utf8'), size };
  } finally {
    await handle.close();
  }
}

/** A text cut to at most `maxBytes` UTF-8 bytes on a character boundary. */
export function cutUtf8(text: string, maxBytes: number): { readonly text: string; readonly cut: boolean } {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= maxBytes) return { text, cut: false };
  let end = maxBytes;
  // Back off continuation bytes (10xxxxxx) so the cut never splits a character.
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return { text: bytes.subarray(0, end).toString('utf8'), cut: true };
}

export const byteLength = (text: string): number => Buffer.byteLength(text, 'utf8');

/**
 * A file's lines from the last to the first, read in chunks from the end (memory stays at about one chunk plus one
 * line). A newline byte never occurs inside a UTF-8 character, so splitting the bytes there is safe.
 */
export async function* linesBackward(absolute: string, chunkBytes = BACKWARD_CHUNK): AsyncGenerator<string> {
  const handle = await open(absolute, 'r');
  try {
    let position = (await handle.stat()).size;
    let carry: Buffer = Buffer.alloc(0);
    while (position > 0) {
      const length = Math.min(chunkBytes, position);
      position -= length;
      const chunk = Buffer.alloc(length);
      let done = 0;
      while (done < length) {
        const { bytesRead } = await handle.read(chunk, done, length - done, position + done);
        if (bytesRead === 0) break;
        done += bytesRead;
      }
      let buffer = carry.length === 0 ? chunk : Buffer.concat([chunk, carry]);
      let end = buffer.length;
      for (let index = buffer.lastIndexOf(0x0a, end - 1); index >= 0; index = buffer.lastIndexOf(0x0a, end - 1)) {
        const line = buffer.subarray(index + 1, end).toString('utf8');
        if (line.trim() !== '') yield line;
        end = index;
        if (end === 0) break;
      }
      buffer = buffer.subarray(0, end);
      carry = Buffer.from(buffer);
    }
    const first = carry.toString('utf8');
    if (first.trim() !== '') yield first;
  } finally {
    await handle.close();
  }
}

/** A file's lines in order, streamed (journals can hold large results). */
export async function* linesForward(absolute: string): AsyncGenerator<string> {
  const handle = await open(absolute, 'r');
  try {
    for await (const line of handle.readLines({ encoding: 'utf8' })) if (line.trim() !== '') yield line;
  } finally {
    await handle.close();
  }
}

/** A parsed JSON line, or null for one that is not an object. */
export function jsonLine(line: string): Readonly<Record<string, unknown>> | null {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)
      : null;
  } catch {
    return null;
  }
}

export const stringOf = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** An ISO timestamp from a string or epoch milliseconds (as written), or null. */
export function timestampOf(value: unknown): string | null {
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  return null;
}

/** `relative` joined under `root` only when it stays there (a name from a file is never trusted as a path). */
export function inside(root: string, relative: string): string | null {
  const target = path.resolve(root, relative);
  return target === root || target.startsWith(`${root}${path.sep}`) ? target : null;
}

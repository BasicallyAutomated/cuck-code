/**
 * Bytes ⇄ text the way the protocol defines it (../protocol/tools.ts): UTF-8 (BOM kept), UTF-16 with a BOM,
 * binary when a NUL byte shows in the first 8 KiB or the bytes do not decode; `\n` inside, the file's own line
 * ending outside.
 */
import type { DetectedLineEnding, LineEnding, TextEncodingName } from '../protocol/tools.ts';

/** How far binary detection looks for a NUL byte (git and ripgrep look at about this much). */
export const BINARY_SNIFF_BYTES = 8_192;

export interface DecodedText {
  readonly binary: false;
  /** With `\n` line endings. */
  readonly text: string;
  readonly encoding: TextEncodingName;
  readonly lineEnding: DetectedLineEnding;
}

export type Decoded = DecodedText | { readonly binary: true };

function hasBom(bytes: Uint8Array, bom: readonly number[]): boolean {
  return bom.every((byte, index) => bytes[index] === byte);
}

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;
const UTF16LE_BOM = [0xff, 0xfe] as const;
const UTF16BE_BOM = [0xfe, 0xff] as const;

/** The line ending a text uses (before normalization). */
export function detectLineEnding(text: string): DetectedLineEnding {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  if (crlf === 0 && lf === 0) return 'none';
  if (crlf > 0 && lf > 0) return 'mixed';
  return crlf > 0 ? 'crlf' : 'lf';
}

export function decodeText(bytes: Uint8Array): Decoded {
  let encoding: TextEncodingName = 'utf-8';
  let body = bytes;
  if (hasBom(bytes, UTF16LE_BOM)) encoding = 'utf-16le';
  else if (hasBom(bytes, UTF16BE_BOM)) encoding = 'utf-16be';
  else if (hasBom(bytes, UTF8_BOM)) {
    encoding = 'utf-8-bom';
    body = bytes.subarray(UTF8_BOM.length);
  }
  if (encoding === 'utf-8' || encoding === 'utf-8-bom') {
    if (body.subarray(0, BINARY_SNIFF_BYTES).includes(0)) return { binary: true };
  }
  let text: string;
  try {
    text =
      encoding === 'utf-16le' || encoding === 'utf-16be'
        ? new TextDecoder(encoding, { fatal: true }).decode(bytes.subarray(2))
        : new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return { binary: true };
  }
  if ((encoding === 'utf-16le' || encoding === 'utf-16be') && text.slice(0, BINARY_SNIFF_BYTES).includes('\0')) {
    return { binary: true };
  }
  return { binary: false, text: text.replace(/\r\n/g, '\n'), encoding, lineEnding: detectLineEnding(text) };
}

export function isBinary(bytes: Uint8Array): boolean {
  return decodeText(bytes).binary;
}

function utf16(text: string, littleEndian: boolean): Uint8Array {
  const out = new Uint8Array(2 + text.length * 2);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0xfeff, littleEndian);
  for (let i = 0; i < text.length; i += 1) view.setUint16(2 + i * 2, text.charCodeAt(i), littleEndian);
  return out;
}

/** Text with `\n` line endings → the file's bytes. */
export function encodeText(text: string, encoding: TextEncodingName, lineEnding: LineEnding): Uint8Array {
  const body = lineEnding === 'crlf' ? text.replace(/\r?\n/g, '\r\n') : text.replace(/\r\n/g, '\n');
  switch (encoding) {
    case 'utf-16le':
      return utf16(body, true);
    case 'utf-16be':
      return utf16(body, false);
    case 'utf-8-bom': {
      const encoded = new TextEncoder().encode(body);
      const out = new Uint8Array(UTF8_BOM.length + encoded.length);
      out.set(UTF8_BOM);
      out.set(encoded, UTF8_BOM.length);
      return out;
    }
    case 'utf-8':
      return new TextEncoder().encode(body);
  }
}

/** The ending to write back: the file's own when it has one, else `fallback`. */
export function lineEndingToKeep(detected: DetectedLineEnding | null, fallback: LineEnding): LineEnding {
  return detected === 'crlf' ? 'crlf' : detected === 'lf' ? 'lf' : fallback;
}

/** Lines of `\n` text: an empty text has none; a final `\n` does not start another line. */
export function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += BASE64.charAt((n >> 18) & 63) + BASE64.charAt((n >> 12) & 63);
    out += b === undefined ? '=' : BASE64.charAt((n >> 6) & 63);
    out += c === undefined ? '=' : BASE64.charAt(n & 63);
  }
  return out;
}

/** UTF-8 bytes of a string (for size limits). */
export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Decodes command output leniently (invalid bytes → U+FFFD), keeping a multi-byte character split across chunks. */
export class StreamDecoder {
  readonly #decoder = new TextDecoder('utf-8');

  write(chunk: Uint8Array | string): string {
    return typeof chunk === 'string' ? chunk : this.#decoder.decode(chunk, { stream: true });
  }

  end(): string {
    return this.#decoder.decode();
  }
}

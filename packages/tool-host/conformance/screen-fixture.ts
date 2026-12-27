/**
 * Test fixture for screenshots from a worker (A3.23): a stand-in display for a machine with none, and a reader for
 * the PNG that comes back. `fakeDisplay` writes an `xwd` program that prints a real X11 ZPixmap dump of a known
 * picture (32 bits per pixel, least significant byte first, the masks a true-colour X server uses), so the worker's
 * own decode, scale and PNG encode run for real; the environment it answers points DISPLAY and PATH at it.
 */
import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateSync } from 'node:zlib';

/** An X11 `xwd` dump of `width` × `height` pixels, each `colour(x, y)` as [r, g, b]. */
export function xwdDump(width: number, height: number, colour: (x: number, y: number) => readonly number[]): Buffer {
  const name = Buffer.from('fake\0');
  const headerSize = 100 + name.byteLength;
  const header = Buffer.alloc(100);
  const fields = [
    headerSize,
    7,
    2,
    24,
    width,
    height,
    0,
    0,
    32,
    0,
    32,
    32,
    width * 4,
    4,
    0xff0000,
    0x00ff00,
    0x0000ff,
    8,
    256,
    0,
    width,
    height,
    0,
    0,
    0,
  ];
  fields.forEach((value, index) => header.writeUInt32BE(value, index * 4));
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const [r = 0, g = 0, b = 0] = colour(x, y);
      pixels.writeUInt32LE((r << 16) | (g << 8) | b, (y * width + x) * 4);
    }
  return Buffer.concat([header, name, pixels]);
}

/** A folder with an `xwd` that prints the dump, and the environment that makes it this machine's display. */
export async function fakeDisplay(
  dump: Buffer,
): Promise<{ readonly dir: string; readonly env: Record<string, string> }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cc-display-'));
  await writeFile(path.join(dir, 'screen.xwd'), dump);
  await writeFile(path.join(dir, 'xwd'), `#!/bin/sh\nexec cat "${path.join(dir, 'screen.xwd')}"\n`);
  await chmod(path.join(dir, 'xwd'), 0o755);
  return { dir, env: { DISPLAY: ':42', WAYLAND_DISPLAY: '', PATH: `${dir}:${process.env['PATH'] ?? ''}` } };
}

/** The RGB pixels of an 8-bit RGB, unfiltered PNG (what the worker writes), or null when it is not one. */
export function pngPixels(
  png: Uint8Array,
): { width: number; height: number; at: (x: number, y: number) => number[] } | null {
  const bytes = Buffer.from(png);
  if (bytes.readUInt32BE(12) !== 0x49484452) return null; // IHDR first
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (bytes[24] !== 8 || bytes[25] !== 2) return null;
  const idat: Buffer[] = [];
  for (let at = 8; at < bytes.byteLength;) {
    const length = bytes.readUInt32BE(at);
    if (bytes.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(bytes.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 3 + 1;
  if (raw.byteLength !== stride * height) return null;
  return {
    width,
    height,
    at: (x, y) => [...raw.subarray(y * stride + 1 + x * 3, y * stride + 1 + x * 3 + 3)],
  };
}

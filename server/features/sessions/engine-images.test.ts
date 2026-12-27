/**
 * The picture rules for a Claude Code turn's image blocks (./engine-images.ts): only a picture the API certainly
 * takes becomes a block (a refused one would poison every later `--resume` turn of the session).
 */
import { describe, expect, it } from 'vitest';
import { engineImageOf, imageSize, MAX_IMAGE_BASE64_CHARS, sniffImage } from './engine-images.ts';

const png = (width: number, height: number, length = 33): Uint8Array => {
  const bytes = new Uint8Array(length);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
};
/** SOI, an APP0 segment of two bytes, then a baseline frame header (precision, height, width, components). */
const jpeg = (width: number, height: number): Uint8Array => {
  const head = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0];
  const frame = [0xff, 0xc0, 0, 11, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3, 0, 0, 0];
  return Uint8Array.from([...head, ...frame]);
};
const gif = (width: number, height: number): Uint8Array =>
  Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, width & 0xff, width >> 8, height & 0xff, height >> 8]);
const webpX = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58]);
  const w = width - 1;
  const h = height - 1;
  bytes.set([w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff, h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff], 24);
  return bytes;
};

describe('a Claude Code turn’s image blocks', () => {
  it('reads each format’s signature and size', () => {
    expect(sniffImage(png(3, 2))).toBe('image/png');
    expect(imageSize(png(3, 2), 'image/png')).toEqual({ width: 3, height: 2 });
    expect(imageSize(jpeg(640, 480), 'image/jpeg')).toEqual({ width: 640, height: 480 });
    expect(imageSize(gif(10, 20), 'image/gif')).toEqual({ width: 10, height: 20 });
    expect(imageSize(webpX(1200, 900), 'image/webp')).toEqual({ width: 1200, height: 900 });
  });

  it('sends a small, true picture as a block', () => {
    expect(engineImageOf(png(3, 2), 'image/png')?.mediaType).toBe('image/png');
    expect(engineImageOf(jpeg(640, 480), 'image/jpeg')?.mediaType).toBe('image/jpeg');
  });

  it('keeps as a file: a mislabelled one, unreadable bytes, too large a side, too large once encoded', () => {
    expect(engineImageOf(png(3, 2), 'image/jpeg')).toBeNull();
    expect(engineImageOf(new TextEncoder().encode('not a picture'), 'image/png')).toBeNull();
    expect(engineImageOf(png(9000, 10), 'image/png')).toBeNull();
    // 4.5 MB of raw bytes encode to 6 MB: past the API's 5 MB.
    expect(engineImageOf(png(100, 100, 4_500_000), 'image/png')).toBeNull();
    // Just under the encoded limit is still a block.
    const under = Math.floor((MAX_IMAGE_BASE64_CHARS / 4) * 3) - 3;
    expect(engineImageOf(png(100, 100, under), 'image/png')).not.toBeNull();
  });
});

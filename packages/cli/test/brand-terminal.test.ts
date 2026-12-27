/**
 * The brand in the terminal: the terminal tones by background (dark, light, unknown), the plain glyph set where the
 * terminal cannot draw the brand's, the OSC 11 background query, and the thread block the permission question uses.
 */
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { brand } from '../../../brand/brand.config.ts';
import type { BrandTerminal } from '../../../brand/types.ts';
import { brandSchema } from '../../../brand/brand.schema.ts';
import {
  BACKGROUND_TIMEOUT_MS,
  parseBackgroundReply,
  queryBackground,
  schemeOfBackground,
} from '../src/terminal/background.ts';
import { createPainter, stripAnsi } from '../src/terminal/colors.ts';
import { ASCII_GLYPHS, GLYPHS, detectUnicode } from '../src/terminal/glyphs.ts';
import { panel, threadPanel, visibleWidth } from '../src/terminal/layout.ts';

/** The brand's terminal tones, typed wide (a brand file may leave them out). */
const TERMINAL = brand.terminal as BrandTerminal | undefined;

const rgbOf = (hex: string): string => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(';');

describe('the terminal tones', () => {
  const terminal = TERMINAL;

  it('are in the brand file, valid, and the unknown set has no fills', () => {
    expect(terminal).toBeDefined();
    expect(brandSchema.safeParse(brand).success).toBe(true);
    const withFills = {
      ...brand,
      terminal: { ...terminal, unknown: { ...terminal?.unknown, tints: terminal?.dark.tints } },
    };
    // NEGATIVE CONTROL: fills on the unknown background are refused (they cannot be chosen against nothing).
    expect(brandSchema.safeParse(withFills).success).toBe(false);
  });

  it('paint the accent, success and danger for the background, not the app’s surface roles', () => {
    for (const scheme of ['dark', 'light', 'unknown'] as const) {
      const painter = createPainter({ level: 3, scheme });
      const tones = terminal?.[scheme];
      expect(painter.paint('accent', 'x')).toBe(`\u001B[38;2;${rgbOf(tones?.accent ?? '')}mx\u001B[39m`);
      expect(painter.paint('success', 'x')).toContain(rgbOf(tones?.success ?? ''));
      expect(painter.paint('danger', 'x')).toContain(rgbOf(tones?.danger ?? ''));
    }
    // A path or a command is the default ink (no colour), the B terminal pen.
    expect(createPainter({ level: 3 }).path('src/a.ts')).toBe('src/a.ts');
  });

  it('fill only on a known background with 256 colours and up; diff rows only at 24-bit', () => {
    expect(createPainter({ level: 3, scheme: 'dark' }).tinted).toBe(true);
    expect(createPainter({ level: 3, scheme: 'dark' }).diffTinted).toBe(true);
    expect(createPainter({ level: 2, scheme: 'light' }).tinted).toBe(true);
    expect(createPainter({ level: 2, scheme: 'light' }).diffTinted).toBe(false);
    expect(createPainter({ level: 3, scheme: 'unknown' }).tinted).toBe(false);
    expect(createPainter({ level: 3, scheme: 'unknown' }).diffTinted).toBe(false);
    expect(createPainter({ level: 1, scheme: 'dark' }).tinted).toBe(false);
    const fill = terminal?.light.tints?.ask ?? '';
    expect(createPainter({ level: 3, scheme: 'light' }).tint('ask', 'x')).toBe(
      `\u001B[48;2;${rgbOf(fill)}mx\u001B[49m`,
    );
    // The faint tone where the set has one; the dim attribute on the unknown background.
    expect(createPainter({ level: 3, scheme: 'dark' }).faint('│')).toContain(rgbOf(terminal?.dark.faint ?? ''));
    expect(createPainter({ level: 3, scheme: 'unknown' }).faint('│')).toBe('\u001B[2m│\u001B[22m');
  });

  it('fall back to the app’s colour pairs for a brand without them (no fills on an unknown background)', () => {
    const painter = createPainter({ level: 3, scheme: 'dark', terminal: null });
    expect(painter.paint('accent', 'x')).toContain(rgbOf(brand.color.accent.dark));
    expect(painter.tinted).toBe(true);
    expect(createPainter({ level: 3, scheme: 'unknown', terminal: null }).tinted).toBe(false);
  });
});

describe('the glyphs', () => {
  it('fall back to plain ASCII where the terminal cannot draw them', () => {
    expect(detectUnicode({ LANG: 'en_US.UTF-8' }, 'linux')).toBe(true);
    expect(detectUnicode({ LANG: 'en_US.ISO-8859-1' }, 'linux')).toBe(false);
    expect(detectUnicode({ LC_ALL: 'C', LANG: 'en_US.UTF-8' }, 'linux')).toBe(false);
    expect(detectUnicode({ TERM: 'linux', LANG: 'en_US.UTF-8' }, 'linux')).toBe(false);
    expect(detectUnicode({}, 'darwin')).toBe(true);
    expect(detectUnicode({}, 'win32')).toBe(false);
    expect(detectUnicode({ WT_SESSION: 'x' }, 'win32')).toBe(true);
    expect(detectUnicode({ LANG: 'C' }, 'linux', '0')).toBe(true);
    expect(detectUnicode({ LANG: 'en_US.UTF-8' }, 'linux', '1')).toBe(false);
  });

  it('are one table, the brand pen (the tag eye’s iris and the ✓ ✕ signs) and its ASCII twin', () => {
    expect(`${GLYPHS.mark.open}${GLYPHS.mark.iris}${GLYPHS.mark.close}`).toBe('<●>');
    expect(`${ASCII_GLYPHS.mark.open}${ASCII_GLYPHS.mark.iris}${ASCII_GLYPHS.mark.close}`).toBe('<o>');
    expect([GLYPHS.step, GLYPHS.thinking, GLYPHS.edit, GLYPHS.done, GLYPHS.failed, GLYPHS.thread]).toEqual([
      '▪',
      '∴',
      '±',
      '✓',
      '✕',
      '▌',
    ]);
    expect(Object.keys(ASCII_GLYPHS).sort()).toEqual(Object.keys(GLYPHS).sort());
    // Every plain sign is printable ASCII.
    expect(JSON.stringify(ASCII_GLYPHS)).toMatch(/^[\x20-\x7E]*$/u);
    expect(createPainter({ level: 0, unicode: false }).glyphs).toBe(ASCII_GLYPHS);
  });
});

describe('the thread block', () => {
  it('draws the thread down every row, filled across the width where the terminal fills', () => {
    const lines = ['ALLOW COMMAND   pnpm add zod', '[y] once  [n] no'];
    expect(threadPanel(lines, createPainter({ level: 0 }), { width: 40, tint: 'ask', thread: 'accent' })).toBe(
      '▌ ALLOW COMMAND   pnpm add zod\n▌ [y] once  [n] no',
    );
    const painter = createPainter({ level: 3, scheme: 'dark' });
    const rows = threadPanel(lines, painter, { width: 40, tint: 'ask', thread: 'accent', indent: 2 }).split('\n');
    for (const row of rows) {
      expect(visibleWidth(row)).toBe(40);
      expect(row).toContain(`\u001B[38;2;${rgbOf(TERMINAL?.dark.accent ?? '')}m▌`);
      expect(stripAnsi(row).startsWith('  ▌ ')).toBe(true);
    }
    // The plain set keeps a panel to its text rows (no half blocks to round it off).
    const plainSet = createPainter({ level: 3, scheme: 'dark', unicode: false });
    expect(panel(['x'], plainSet, { width: 10, tint: 'panel' }).split('\n')).toHaveLength(1);
  });
});

describe('the OSC 11 background query', () => {
  it('reads the colour in the answer, at any channel width, and tells dark from light', () => {
    expect(parseBackgroundReply('\u001B]11;rgb:1e1e/1e1e/1e1e\u001B\\')).toEqual({ r: 30, g: 30, b: 30 });
    expect(parseBackgroundReply('\u001B]11;rgb:ff/ff/ff\u0007')).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseBackgroundReply('\u001B]11;rgba:f/0/0/f\u0007')).toEqual({ r: 255, g: 0, b: 0 });
    expect(parseBackgroundReply('\u001B[?62;22c')).toBeNull();
    expect(schemeOfBackground({ r: 30, g: 30, b: 30 })).toBe('dark');
    expect(schemeOfBackground({ r: 255, g: 255, b: 255 })).toBe('light');
    expect(schemeOfBackground({ r: 0x00, g: 0x2b, b: 0x36 })).toBe('dark');
    expect(schemeOfBackground({ r: 0xfd, g: 0xf6, b: 0xe3 })).toBe('light');
  });

  class FakeTty extends EventEmitter {
    isTTY = true;
    isRaw = false;
    readonly raw: boolean[] = [];
    paused = false;
    setRawMode(mode: boolean): this {
      this.isRaw = mode;
      this.raw.push(mode);
      return this;
    }
    resume(): this {
      this.paused = false;
      return this;
    }
    pause(): this {
      this.paused = true;
      return this;
    }
  }

  const out = (answer: ((written: string) => void) | null) => ({
    isTTY: true,
    written: '',
    write(text: string) {
      this.written += text;
      answer?.(text);
      return true;
    },
  });

  it('asks once, takes the answer before DA1, and leaves stdin as it was', async () => {
    const stdin = new FakeTty();
    const stdout = out(() => {
      queueMicrotask(() => stdin.emit('data', Buffer.from('\u001B]11;rgb:ffff/ffff/ffff\u001B\\\u001B[?62;c')));
    });
    await expect(queryBackground(stdin, stdout)).resolves.toBe('light');
    expect(stdout.written).toBe('\u001B]11;?\u001B\\\u001B[c');
    expect(stdin.raw).toEqual([true, false]);
    expect(stdin.listenerCount('data')).toBe(0);
  });

  it('stops at DA1 when the terminal ignores OSC 11, and gives up after the timeout when nothing answers', async () => {
    const quiet = new FakeTty();
    const started = Date.now();
    const da1Only = out(() => {
      queueMicrotask(() => quiet.emit('data', '\u001B[?1;2c'));
    });
    await expect(queryBackground(quiet, da1Only)).resolves.toBeNull();
    expect(Date.now() - started).toBeLessThan(BACKGROUND_TIMEOUT_MS);
    const silent = new FakeTty();
    await expect(queryBackground(silent, out(null), 20)).resolves.toBeNull();
    expect(silent.listenerCount('data')).toBe(0);
    // NEGATIVE CONTROL: no terminal on either side, nothing is written.
    const pipe = out(null);
    const notTty = Object.assign(new FakeTty(), { isTTY: false });
    await expect(queryBackground(notTty, pipe)).resolves.toBeNull();
    expect(pipe.written).toBe('');
  });
});

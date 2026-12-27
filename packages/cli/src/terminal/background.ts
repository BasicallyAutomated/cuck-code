/**
 * What colour the terminal's background is, asked of the terminal itself: OSC 11 (`ESC ] 11 ; ? ST`), which xterm,
 * iTerm2, kitty, WezTerm, Alacritty, foot, GNOME Terminal (VTE), Konsole, Windows Terminal and tmux answer with
 * `ESC ] 11 ; rgb:RRRR/GGGG/BBBB ST`. A primary device attributes query (DA1, `ESC [ c`) goes right after it:
 * every terminal answers that one, in order, so a terminal that ignores OSC 11 is known at once instead of after
 * the timeout. Asked once, before the session takes the keyboard, and only when both stdin and stdout are a
 * terminal, and not when the `theme` setting names one; its answer comes ahead of `COLORFGBG`, which a terminal sets
 * once and a profile switch leaves stale (./colors.ts › detectScheme).
 */
import type { Scheme } from './colors.ts';

/** How long to wait for the answer (a terminal that answers does so in a few milliseconds, also over SSH). */
export const BACKGROUND_TIMEOUT_MS = 100;

const QUERY = '\u001B]11;?\u001B\\\u001B[c';

/** The background colour in a terminal's OSC 11 answer (0–255 per channel), or null when `reply` has none. */
export function parseBackgroundReply(reply: string): { r: number; g: number; b: number } | null {
  // eslint-disable-next-line no-control-regex -- the reply starts with ESC
  const match = /\u001B\]11;rgba?:([0-9a-f]{1,4})\/([0-9a-f]{1,4})\/([0-9a-f]{1,4})/i.exec(reply);
  if (match === null) return null;
  // Each channel has 1–4 hex digits: scale it by its own width ("ff" and "ffff" are both full).
  const channel = (hex: string): number => Math.round((parseInt(hex, 16) / (16 ** hex.length - 1)) * 255);
  return { r: channel(match[1] ?? '0'), g: channel(match[2] ?? '0'), b: channel(match[3] ?? '0') };
}

/** Dark or light, by the background's relative luminance (WCAG): light above the mid grey. */
export function schemeOfBackground(rgb: { r: number; g: number; b: number }): Scheme {
  const linear = (value: number): number => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * linear(rgb.r) + 0.7152 * linear(rgb.g) + 0.0722 * linear(rgb.b);
  // The luminance whose contrast with black equals its contrast with white.
  return luminance > 0.179 ? 'light' : 'dark';
}

/** Whether DA1's answer (`ESC [ ? … c`) has arrived: the terminal has said all it will. */
// eslint-disable-next-line no-control-regex -- the reply starts with ESC
const answered = (reply: string): boolean => /\u001B\[\?[0-9;]*c/.test(reply);

export interface TtyIn {
  readonly isTTY?: boolean;
  isRaw?: boolean;
  setRawMode?(mode: boolean): unknown;
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
  off(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
  resume(): unknown;
  pause(): unknown;
}

export interface TtyOut {
  readonly isTTY?: boolean;
  write(text: string): unknown;
}

/**
 * Asks the terminal for its background (see the header): its scheme, or null when it does not answer in time, or
 * stdin or stdout is not a terminal. Puts stdin's raw mode back and pauses it (the session resumes it).
 */
export async function queryBackground(
  stdin: TtyIn,
  stdout: TtyOut,
  timeoutMs = BACKGROUND_TIMEOUT_MS,
): Promise<Scheme | null> {
  if (stdin.isTTY !== true || stdout.isTTY !== true || stdin.setRawMode === undefined) return null;
  const wasRaw = stdin.isRaw === true;
  let reply = '';
  return await new Promise<Scheme | null>((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      stdin.off('data', listen);
      if (!wasRaw) stdin.setRawMode?.(false);
      stdin.pause();
      const rgb = parseBackgroundReply(reply);
      resolve(rgb === null ? null : schemeOfBackground(rgb));
    };
    const listen = (chunk: Buffer | string): void => {
      reply += typeof chunk === 'string' ? chunk : chunk.toString('latin1');
      if (answered(reply)) finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    stdin.setRawMode?.(true);
    stdin.on('data', listen);
    stdin.resume();
    stdout.write(QUERY);
  });
}

/**
 * Brand colours in the terminal. The brand's terminal tones (brand/brand.config.ts › terminal: chosen for a terminal's
 * own background, by dark, light or unknown background) are painted as 24-bit colour where the terminal has it, else
 * the nearest of the 256-colour palette, else the nearest of the 16 basic colours; a brand without that block is
 * painted in the app's colour pairs. `NO_COLOR` (any value) turns colour off, and output that is not a terminal (a
 * pipe, a file, CI logs) gets no escape codes at all. `FORCE_COLOR=0|1|2|3` overrides the detection (none, 16, 256,
 * truecolor).
 *
 * The background: the `theme` setting, else the terminal's answer to an OSC 11 query (./background.ts, asked before
 * the session starts), else `COLORFGBG`, else unknown — mid tones that read on either and no fills. Fills (panels,
 * the prompt and status bars) need 256 colours; a diff's line fills need 24-bit, and below that its sign and line
 * are coloured instead (a 256-colour fill is too coarse to tell an added line from a removed one).
 *
 * Everything the CLI prints goes through one `Painter`, so tests pin the level (`createPainter({ level: 0 })`).
 */
import type { BrandColors, BrandTerminal, ColorRole, TerminalTints, TerminalTones } from '../../../../brand/types.ts';
import { schemeColorOf } from '../../../../brand/color-refs.ts';
import type { SyntaxScope } from '../../../../brand/syntax-scopes.ts';
import { mustParseColor, type Rgba } from '../../../../tools/vite-plugin-brand/color.ts';
import { brand, envName } from '../brand.ts';
import { ASCII_GLYPHS, GLYPHS, detectUnicode, type GlyphSet } from './glyphs.ts';

/** 0: no colour; 1: 16 colours; 2: 256 colours; 3: 24-bit. */
export type ColorLevel = 0 | 1 | 2 | 3;
/** A terminal background the CLI knows. */
export type Scheme = 'dark' | 'light';
/** The background as detected: `unknown` when nothing said. */
export type Background = Scheme | 'unknown';

/** What the CLI paints, by meaning. Each maps to a terminal tone, or (a brand without one) to an app colour role. */
export const TERMINAL_ROLES = {
  accent: 'accent',
  muted: 'fgSubtle',
  /** Decoration: a diff's gutter. */
  faint: 'borderStrong',
  success: 'success',
  danger: 'danger',
  warning: 'warning',
  focus: 'focusRing',
  /** Secondary text: a step's verb, the status bar's labels. */
  secondary: 'fgSubtle',
  /** The empty prompt's hint. */
  placeholder: 'fgSubtle',
} as const satisfies Readonly<Record<string, ColorRole>>;
export type TerminalRole = keyof typeof TERMINAL_ROLES;

/** The terminal tone each role takes (brand.terminal). `faint` falls back to the dim attribute when a set has none. */
const ROLE_TONES: Readonly<Record<TerminalRole, keyof Omit<TerminalTones, 'tints'>>> = {
  accent: 'accent',
  muted: 'muted',
  faint: 'faint',
  success: 'success',
  danger: 'danger',
  warning: 'warning',
  focus: 'accent',
  secondary: 'muted',
  placeholder: 'muted',
};

/** Background fills (the filled panels and bars), by what they fill; for a brand without terminal tones, app roles. */
export const TERMINAL_TINTS = {
  /** A filled panel (an edit's unchanged rows). */
  panel: 'surfaceSunken',
  /** The prompt bar. */
  input: 'surface',
  /** The status bar. */
  status: 'surfaceSunken',
  /** The permission question. */
  ask: 'surfaceRaised',
  /** An added diff line (24-bit only). */
  diffAdd: 'successSubtle',
  /** A removed diff line (24-bit only). */
  diffDel: 'dangerSubtle',
} as const satisfies Readonly<Record<keyof TerminalTints, ColorRole>>;
export type TerminalTint = keyof typeof TERMINAL_TINTS;

type Env = Readonly<Record<string, string | undefined>>;

/** How many colours `stream` can show, from the environment (see the header). */
export function detectColorLevel(
  env: Env,
  stream: { readonly isTTY?: boolean },
  platform = process.platform,
): ColorLevel {
  if (env['NO_COLOR'] !== undefined && env['NO_COLOR'] !== '') return 0;
  const forced = env['FORCE_COLOR'];
  if (forced !== undefined) {
    if (forced === '0' || forced === 'false') return 0;
    if (forced === '2') return 2;
    if (forced === '3') return 3;
    return Math.max(1, stream.isTTY === true ? detectTerminal(env, platform) : 1) as ColorLevel;
  }
  if (stream.isTTY !== true) return 0;
  return detectTerminal(env, platform);
}

function detectTerminal(env: Env, platform: string): ColorLevel {
  const term = env['TERM'] ?? '';
  if (term === 'dumb') return 0;
  const colorterm = (env['COLORTERM'] ?? '').toLowerCase();
  if (colorterm === 'truecolor' || colorterm === '24bit') return 3;
  if (env['WT_SESSION'] !== undefined) return 3;
  const program = env['TERM_PROGRAM'] ?? '';
  if (['iTerm.app', 'WezTerm', 'vscode', 'ghostty'].includes(program)) return 3;
  if (/-256(?:colou?r)?$/i.test(term) || /^(?:xterm-kitty|alacritty|foot)/.test(term)) return 2;
  if (platform === 'win32') return 2;
  return term === '' ? 0 : 1;
}

/**
 * Dark, light or unknown: the user's `theme` setting, else what the terminal answered when asked (`queried`, from
 * ./background.ts), else `COLORFGBG` (set by many terminals: "fg;bg", a light background is colour 7 or 15, a dark
 * one 0 or 8), else unknown.
 */
export function detectScheme(env: Env, setting: 'auto' | Scheme = 'auto', queried: Scheme | null = null): Background {
  if (setting !== 'auto') return setting;
  if (queried !== null) return queried;
  const background = (env['COLORFGBG'] ?? '').split(';').at(-1);
  if (background === '7' || background === '15') return 'light';
  if (background !== undefined && /^\d+$/.test(background)) return 'dark';
  return 'unknown';
}

// ── colour conversion ─────────────────────────────────────────────────────────────────────────────

const byte = (channel: number): number => Math.max(0, Math.min(255, Math.round(channel * 255)));

/** The xterm 256-colour palette's RGB values (16 system colours, the 6×6×6 cube, the 24 greys). */
const XTERM_16: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],
  [205, 0, 0],
  [0, 205, 0],
  [205, 205, 0],
  [0, 0, 238],
  [205, 0, 205],
  [0, 205, 205],
  [229, 229, 229],
  [127, 127, 127],
  [255, 0, 0],
  [0, 255, 0],
  [255, 255, 0],
  [92, 92, 255],
  [255, 0, 255],
  [0, 255, 255],
  [255, 255, 255],
];
const CUBE = [0, 95, 135, 175, 215, 255] as const;

const distance = (a: readonly number[], b: readonly number[]): number =>
  // Weighted for the eye (green counts most), good enough to pick a palette entry.
  2 * ((a[0] ?? 0) - (b[0] ?? 0)) ** 2 + 4 * ((a[1] ?? 0) - (b[1] ?? 0)) ** 2 + 3 * ((a[2] ?? 0) - (b[2] ?? 0)) ** 2;

/** The nearest xterm-256 index (cube or grey ramp; the 16 system colours vary by terminal, so never those). */
export function nearest256(rgb: readonly [number, number, number]): number {
  const cubeIndex = (value: number): number => {
    let best = 0;
    for (let i = 1; i < CUBE.length; i++) {
      if (Math.abs((CUBE[i] ?? 0) - value) < Math.abs((CUBE[best] ?? 0) - value)) best = i;
    }
    return best;
  };
  const [r, g, b] = rgb.map(cubeIndex) as [number, number, number];
  const cube: [number, number, number] = [CUBE[r] ?? 0, CUBE[g] ?? 0, CUBE[b] ?? 0];
  const grayLevel = Math.max(0, Math.min(23, Math.round(((rgb[0] + rgb[1] + rgb[2]) / 3 - 8) / 10)));
  const gray = 8 + grayLevel * 10;
  return distance(rgb, cube) <= distance(rgb, [gray, gray, gray]) ? 16 + 36 * r + 6 * g + b : 232 + grayLevel;
}

/** The nearest of the 16 basic colours: its SGR foreground code (30–37, 90–97). */
export function nearest16(rgb: readonly [number, number, number]): number {
  let best = 0;
  XTERM_16.forEach((candidate, index) => {
    if (distance(rgb, candidate) < distance(rgb, XTERM_16[best] ?? candidate)) best = index;
  });
  return best < 8 ? 30 + best : 90 + best - 8;
}

function foreground(color: Rgba, level: ColorLevel): string {
  const rgb: [number, number, number] = [byte(color.r), byte(color.g), byte(color.b)];
  if (level === 3) return `\u001B[38;2;${String(rgb[0])};${String(rgb[1])};${String(rgb[2])}m`;
  if (level === 2) return `\u001B[38;5;${String(nearest256(rgb))}m`;
  return `\u001B[${String(nearest16(rgb))}m`;
}

/** A background colour (only at 256 colours and up: the 16 basic ones are too loud to fill with). */
function background(color: Rgba, level: ColorLevel): string {
  const rgb: [number, number, number] = [byte(color.r), byte(color.g), byte(color.b)];
  if (level === 3) return `\u001B[48;2;${String(rgb[0])};${String(rgb[1])};${String(rgb[2])}m`;
  return `\u001B[48;5;${String(nearest256(rgb))}m`;
}

// ── the painter ───────────────────────────────────────────────────────────────────────────────────

export interface Painter {
  readonly level: ColorLevel;
  /** The background the tones were chosen for. */
  readonly scheme: Background;
  /** Escape codes at all (false: plain text, for pipes and files). */
  readonly styled: boolean;
  /** The signs to draw (./glyphs.ts): the brand's, or the plain set where the terminal cannot show them. */
  readonly glyphs: GlyphSet;
  paint(role: TerminalRole, text: string): string;
  /** Muted text: the muted tone, or dim where there is no colour (so NO_COLOR keeps the hierarchy). */
  muted(text: string): string;
  /** Decoration (a gutter): the faint tone, or dim. */
  faint(text: string): string;
  /** A file path or a command line: the default ink (a brand without terminal tones: its link colour in code). */
  path(text: string): string;
  /** Background fills at all (256 colours and up, a known background). Without them a panel falls back to a bar. */
  readonly tinted: boolean;
  /** A diff's line fills (24-bit and a known background): without them its sign and line are coloured instead. */
  readonly diffTinted: boolean;
  /** `text` on a tint's background (unchanged when the tint is not drawn). */
  tint(kind: TerminalTint, text: string): string;
  /** `text` in a tint's colour as its foreground (the half-block edges that round a panel off). */
  tintEdge(kind: TerminalTint, text: string): string;
  /** Code: a syntax scope (brand/syntax-scopes.ts) in the brand's syntax colour; none: the default colour. */
  syntax(scope: SyntaxScope | undefined, text: string): string;
  /** Diff lines: the addition and deletion colours. */
  diff(kind: 'add' | 'del', text: string): string;
  bold(text: string): string;
  dim(text: string): string;
  italic(text: string): string;
  underline(text: string): string;
  inverse(text: string): string;
}

export interface PainterOptions {
  readonly level: ColorLevel;
  /** Default `dark`. */
  readonly scheme?: Background;
  /** Default: any escape codes only when `level > 0`; set true for a NO_COLOR terminal (bold and dim stay). */
  readonly styled?: boolean;
  readonly colors?: BrandColors;
  /** The terminal tones; default the brand's, `null` to paint the app's colour roles. */
  readonly terminal?: BrandTerminal | null;
  /** Draw the brand's glyphs (default true) or the plain set. */
  readonly unicode?: boolean;
}

/** The brand's terminal tones (optional in a brand file: typed wide so a brand without them still compiles here). */
const BRAND_TERMINAL: BrandTerminal | undefined = brand.terminal;

const wrap = (open: string, close: string) => (text: string) => (text === '' ? text : `${open}${text}${close}`);
const plain = (text: string): string => text;

/** The tone of a role and of a tint, for one background (undefined: not drawn). */
interface Tones {
  role(role: TerminalRole): string | undefined;
  tint(kind: TerminalTint): string | undefined;
}

function tonesOf(colors: BrandColors, terminal: BrandTerminal | null, scheme: Background): Tones {
  if (terminal !== null) {
    const set: TerminalTones = terminal[scheme];
    return { role: (role) => set[ROLE_TONES[role]], tint: (kind) => set.tints?.[kind] };
  }
  // No terminal tones: the app's pairs (an unknown background takes the dark ones, and is never filled).
  const side: Scheme = scheme === 'light' ? 'light' : 'dark';
  return {
    role: (role) => colors[TERMINAL_ROLES[role]][side],
    tint: (kind) => (scheme === 'unknown' ? undefined : colors[TERMINAL_TINTS[kind]][side]),
  };
}

export function createPainter(options: PainterOptions): Painter {
  const { level } = options;
  const scheme = options.scheme ?? 'dark';
  const styled = options.styled ?? level > 0;
  const colors = options.colors ?? brand.color;
  const terminal = options.terminal === undefined ? (BRAND_TERMINAL ?? null) : options.terminal;
  const tones = tonesOf(colors, terminal, scheme);
  const glyphs = options.unicode === false ? ASCII_GLYPHS : GLYPHS;
  const cache = new Map<string, string>();
  const open = (value: string): string => {
    const cached = cache.get(value);
    if (cached !== undefined) return cached;
    const code = foreground(mustParseColor(value), level);
    cache.set(value, code);
    return code;
  };
  const color = (value: string | undefined, text: string): string =>
    level === 0 || text === '' || value === undefined ? text : `${open(value)}${text}\u001B[39m`;
  const syntaxColor = (scope: SyntaxScope): string | undefined =>
    // An unknown background: no syntax colours (a colour chosen for one background can vanish on the other).
    scheme === 'unknown' ? undefined : schemeColorOf(colors, colors.syntax[scope])[scheme];
  const dim = styled ? wrap('\u001B[2m', '\u001B[22m') : plain;
  const tinted = level >= 2 && tones.tint('panel') !== undefined;
  const diffTinted = level === 3 && tones.tint('diffAdd') !== undefined;
  const backgrounds = new Map<string, string>();
  const drawn = (kind: TerminalTint): boolean => (kind === 'diffAdd' || kind === 'diffDel' ? diffTinted : tinted);
  const tint = (kind: TerminalTint, text: string): string => {
    const value = tones.tint(kind);
    if (!drawn(kind) || text === '' || value === undefined) return text;
    let code = backgrounds.get(value);
    if (code === undefined) {
      code = background(mustParseColor(value), level);
      backgrounds.set(value, code);
    }
    return `${code}${text}\u001B[49m`;
  };
  const muted = (text: string): string => (level === 0 ? dim(text) : color(tones.role('muted'), text));
  return {
    level,
    scheme,
    styled,
    glyphs,
    tinted,
    diffTinted,
    paint: (role, text) => color(tones.role(role), text),
    muted,
    faint: (text) => {
      const value = tones.role('faint');
      return level === 0 || value === undefined ? dim(text) : color(value, text);
    },
    path: (text) => (terminal !== null ? text : color(syntaxColor('builtIn'), text)),
    tint,
    tintEdge: (kind, text) => (drawn(kind) ? color(tones.tint(kind), text) : text),
    syntax: (scope, text) =>
      scope === undefined
        ? text
        : scheme === 'unknown' && scope === 'comment'
          ? muted(text)
          : color(syntaxColor(scope), text),
    diff: (kind, text) =>
      terminal !== null
        ? color(tones.role(kind === 'add' ? 'success' : 'danger'), text)
        : color(
            syntaxColor(kind === 'add' ? 'addition' : 'deletion') ?? tones.role(kind === 'add' ? 'success' : 'danger'),
            text,
          ),
    bold: styled ? wrap('\u001B[1m', '\u001B[22m') : plain,
    dim,
    italic: styled ? wrap('\u001B[3m', '\u001B[23m') : plain,
    underline: styled ? wrap('\u001B[4m', '\u001B[24m') : plain,
    inverse: styled ? wrap('\u001B[7m', '\u001B[27m') : plain,
  };
}

/**
 * The painter for one output stream, from the environment, the `theme` setting and the background the terminal
 * reported (`queried`; ./background.ts).
 */
export function painterFor(
  stream: { readonly isTTY?: boolean },
  env: Env = process.env,
  theme: 'auto' | Scheme = 'auto',
  queried: Scheme | null = null,
): Painter {
  const level = detectColorLevel(env, stream);
  const terminal = stream.isTTY === true && env['TERM'] !== 'dumb';
  return createPainter({
    level,
    scheme: detectScheme(env, theme, queried),
    styled: level > 0 || terminal,
    unicode: detectUnicode(env, process.platform, env[envName('ASCII')]),
  });
}

/** Removes escape codes (tests, width measurement of plain text). */
export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex -- matching the ESC character is the point
  return text.replaceAll(/\u001B\[[0-9;]*m/g, '');
}

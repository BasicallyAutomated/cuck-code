/**
 * Every character the CLI draws as a sign rather than as words, in one table, so a rebrand changes one file (and the
 * tones in brand/brand.config.ts › terminal). The set is the brand's terminal pen (docs/design-bible/07-graphics.md
 * › The command line):
 *
 *   <●> CUCK CODE   0.1 · project acme/api · server sandbox · sonnet-5.5      the mark: the tag eye, its iris red
 *   ▌ fix the failing session test                                             what you asked (muted thread)
 *   ∴ Thought for 4 s                                                          thinking
 *   ▪ Read   src/auth/session.ts                                               a step
 *   ± Edit   src/auth/session.ts  +4 −2                                        an edit, over its diff (│ gutter)
 *   ✓ 12 passed  ✕ 1 failed                                                    how it went
 *   ▌ ALLOW COMMAND   pnpm add zod                                             the permission thread (red)
 *   ›  Ask, or /help                                                           the prompt
 *
 * `ascii` is the same set for a terminal without the glyphs (a non-UTF-8 locale, the Linux console, the old Windows
 * console): each sign keeps its place and width where it can, so the layout does not move.
 */

export interface GlyphSet {
  /** The tag eye: `<` and `>` as its corners (default ink, dim), the iris (the accent). */
  readonly mark: { readonly open: string; readonly iris: string; readonly close: string };
  /** A step row (`▪ Read a.ts`), and a markdown list's bullet. */
  readonly step: string;
  /** Thinking, and the live "working" line. */
  readonly thinking: string;
  /** An edit's row. */
  readonly edit: string;
  /** Done, and failed. */
  readonly done: string;
  readonly failed: string;
  /** A doctor warning. */
  readonly warn: string;
  /** The thread down a block's left edge: the permission question (accent), what you asked (muted). */
  readonly thread: string;
  /** A diff's and a command output's gutter, a blockquote's bar, a panel's bar where there are no fills. */
  readonly gutter: string;
  /** The prompt's chevron. */
  readonly prompt: string;
  /** A removed and an added diff line's sign. */
  readonly minus: string;
  readonly plus: string;
  /** Between a diff's hunks. */
  readonly ellipsis: string;
  /** A todo: open, in progress, done (the plan, markdown task lists). */
  readonly todo: { readonly open: string; readonly doing: string; readonly done: string };
  /** The half-block rows that round a filled panel off (lower half above it, upper half below). */
  readonly panelTop: string;
  readonly panelBottom: string;
}

export const GLYPHS: GlyphSet = {
  mark: { open: '<', iris: '●', close: '>' },
  step: '▪',
  thinking: '∴',
  edit: '±',
  done: '✓',
  failed: '✕',
  warn: '!',
  thread: '▌',
  gutter: '│',
  prompt: '›',
  minus: '−',
  plus: '+',
  ellipsis: '⋯',
  todo: { open: '□', doing: '▪', done: '■' },
  panelTop: '▄',
  panelBottom: '▀',
};

export const ASCII_GLYPHS: GlyphSet = {
  mark: { open: '<', iris: 'o', close: '>' },
  step: '-',
  thinking: ':',
  edit: '~',
  done: '+',
  failed: 'x',
  warn: '!',
  thread: '|',
  gutter: '|',
  prompt: '>',
  minus: '-',
  plus: '+',
  ellipsis: '...',
  todo: { open: '[ ]', doing: '[~]', done: '[x]' },
  panelTop: ' ',
  panelBottom: ' ',
};

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Whether the terminal can show the glyphs: the locale's character set where one is named (`LC_ALL`, `LC_CTYPE`,
 * `LANG`, first set wins) must be UTF-8; the Linux console (`TERM=linux`) has a font without them; on Windows, only
 * Windows Terminal, VS Code's terminal and ConEmu-family consoles draw them (the old console host shows boxes).
 * `<APP>_ASCII=1` forces the plain set (a support switch), `=0` the glyphs.
 */
export function detectUnicode(env: Env, platform = process.platform, forced?: string): boolean {
  if (forced === '1') return false;
  if (forced === '0') return true;
  if ((env['TERM'] ?? '') === 'linux') return false;
  if (platform === 'win32') {
    return (
      env['WT_SESSION'] !== undefined ||
      env['TERM_PROGRAM'] === 'vscode' ||
      env['ConEmuANSI'] === 'ON' ||
      (env['TERM'] ?? '').startsWith('xterm')
    );
  }
  const locale = [env['LC_ALL'], env['LC_CTYPE'], env['LANG']].find((value) => value !== undefined && value !== '');
  // No locale named (common on macOS GUI launches): assume UTF-8, as every current system is.
  return locale === undefined || /utf-?8/i.test(locale);
}

/** The few painter calls the mark needs (./colors.ts › Painter; a structural type keeps this file import-free). */
interface MarkPainter {
  readonly glyphs: GlyphSet;
  paint(role: 'accent', text: string): string;
  dim(text: string): string;
}

/** The tag eye as text: `<●>`, its corners in the default ink, dim, its iris in the accent (`<o>` in the plain set). */
export function drawMark(painter: MarkPainter): string {
  const { open, iris, close } = painter.glyphs.mark;
  return `${painter.dim(open)}${painter.paint('accent', iris)}${painter.dim(close)}`;
}

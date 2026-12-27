/**
 * The Terminal's engine (its own lazy chunk, loaded by Terminal.tsx through useLazyModule): xterm.js 6 with the DOM
 * renderer, the fit addon and the web-links addon, themed from the brand's tokens.
 *
 *  - Styles: xterm.css (./xterm.css, in the library's layer); the styles xterm writes at run time go to constructed
 *    stylesheets (tools/vite-plugin-csp-styles), so nothing here needs `'unsafe-inline'`.
 *  - Theme: xterm paints concrete colours, so the tokens are resolved where the terminal sits (packages/ui/src/lib/resolved-
 *    tokens.ts) and re-read when the scheme changes. The ANSI palette comes from brand roles and syntax tokens
 *    (TERMINAL_PALETTE), so colours keep their contrast against the code surface in both schemes.
 *  - Size: a ResizeObserver refits once per frame and reports cols × rows only when they change; the font is the
 *    mono face at --cc-font-size-sm (re-read on resize, so a zoomed root font size follows).
 *  - Links (plain URLs and OSC 8 hyperlinks) go to `onLink` — the app's external-link policy — never window.open.
 *  - Keys: Ctrl+Shift+C / Cmd+C copy the selection (`onCopy`); Ctrl+V, Ctrl+Shift+V and Cmd+V paste through the
 *    browser's paste event (Shift+Insert too); Ctrl+C without a selection still sends ^C. Ctrl+V used to reach the
 *    program as ^V, so the shortcut everyone presses pasted nothing (2026-11-23: the Claude sign-in terminal, whose
 *    one job is taking a pasted code; WebKitGTK, the Linux desktop window, binds no paste to Ctrl+Shift+V at all).
 *  - Text typed without a key (an input method's commit, a phone keyboard's suggestion or clipboard chip, dictation:
 *    an `input` event with no keydown) reaches `onInput` in screen-reader mode too. xterm 6 forwards it only when
 *    screen-reader mode is off (CoreBrowserTerminal `_inputEvent`), so with the kit's default it was dropped.
 */
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal as XTerm, type ITheme } from '@xterm/xterm';
import {
  readTokenColors,
  readTokenLength,
  readTokenValue,
  watchColorScheme,
  type TokenName,
} from '../../lib/resolved-tokens.ts';
import { currentOs } from '../../lib/os.ts';
import './xterm.css';

/** xterm's theme slots → the brand token each is read from. */
export const TERMINAL_PALETTE = {
  background: '--cc-color-code-bg',
  foreground: '--cc-color-code-fg',
  cursor: '--cc-color-accent',
  cursorAccent: '--cc-color-code-bg',
  selectionBackground: '--cc-color-selection',
  selectionInactiveBackground: '--cc-color-surface-active',
  scrollbarSliderBackground: '--cc-color-scrollbar-thumb',
  scrollbarSliderHoverBackground: '--cc-color-scrollbar-thumb-hover',
  scrollbarSliderActiveBackground: '--cc-color-scrollbar-thumb-hover',
  // ANSI 0–7: dim text, then the status roles and the accent, two syntax hues, the code ink.
  black: '--cc-color-fg-subtle',
  red: '--cc-color-danger',
  green: '--cc-color-success',
  yellow: '--cc-color-warning',
  blue: '--cc-color-accent',
  magenta: '--cc-color-syntax-keyword',
  cyan: '--cc-color-syntax-type',
  white: '--cc-color-code-fg',
  // ANSI 8–15: the syntax palette (made to read on the code surface).
  brightBlack: '--cc-color-fg-muted',
  brightRed: '--cc-color-syntax-deletion',
  brightGreen: '--cc-color-syntax-addition',
  brightYellow: '--cc-color-syntax-number',
  brightBlue: '--cc-color-syntax-function',
  brightMagenta: '--cc-color-syntax-tag',
  brightCyan: '--cc-color-syntax-attr',
  brightWhite: '--cc-color-code-fg',
} as const satisfies Readonly<Partial<Record<keyof ITheme, TokenName>>>;

export interface TerminalEngineOptions {
  /** The input's accessible name. */
  readonly label: string;
  /** Announced (screen-reader mode) when output arrives too fast to read line by line. */
  readonly tooMuchOutput: string;
  readonly readOnly: boolean;
  readonly screenReaderMode: boolean;
  readonly scrollback: number;
  readonly onInput: (data: string) => void;
  readonly onResize: (size: { readonly cols: number; readonly rows: number }) => void;
  readonly onLink: (url: string) => void;
  /** The copy shortcut was pressed with a selection: copy it (synchronously, inside the key event). */
  readonly onCopy: (text: string) => void;
}

export interface TerminalEngine {
  readonly write: (data: string) => void;
  readonly clear: () => void;
  readonly focus: () => void;
  readonly selection: () => string;
  readonly update: (
    options: Pick<TerminalEngineOptions, 'label' | 'readOnly' | 'screenReaderMode' | 'scrollback'>,
  ) => void;
  readonly dispose: () => void;
}

function isCopyKey(event: KeyboardEvent, mac: boolean): boolean {
  const key = event.key.toLowerCase();
  return mac ? event.metaKey && !event.ctrlKey && key === 'c' : event.ctrlKey && event.shiftKey && key === 'c';
}

/** Cmd+V on Apple platforms; elsewhere Ctrl+V and Ctrl+Shift+V (never with Alt: AltGr is Ctrl+Alt on Windows). */
function isPasteKey(event: KeyboardEvent, mac: boolean): boolean {
  const key = event.key.toLowerCase();
  if (key !== 'v' || event.altKey) return false;
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** The brand theme where `element` sits (a read-only terminal's cursor takes the background: none shows). */
function themeFor(element: Element, readOnly: boolean): ITheme {
  const theme = readTokenColors(element, TERMINAL_PALETTE);
  return readOnly ? { ...theme, cursor: theme.background, cursorAccent: theme.background } : theme;
}

/**
 * The mono face at the small step, in px, as xterm measures fonts. Whatever does not resolve (jsdom has no layout)
 * is left out, so xterm keeps its own default for it.
 */
/**
 * A character's height as xterm measures it (CharSizeService): the font's ascent + descent through canvas text
 * metrics where the engine has them, else a measuring span's offsetHeight. 0 where nothing is laid out (jsdom).
 */
function charHeight(element: Element, family: string, fontSize: number): number {
  // The CSS `font` shorthand: size, then family.
  const font = [`${String(fontSize)}px`, family].join(' ');
  try {
    const context = new OffscreenCanvas(1, 1).getContext('2d');
    if (context !== null) {
      context.font = font;
      const metrics = context.measureText('W');
      if ('fontBoundingBoxAscent' in metrics) return metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent;
    }
  } catch {
    // No OffscreenCanvas (or no 2D context): measure in the DOM, as xterm then does.
  }
  const probe = element.ownerDocument.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.font = font;
  probe.textContent = 'W';
  element.appendChild(probe);
  try {
    return probe.offsetHeight;
  } finally {
    probe.remove();
  }
}

/**
 * The mono face at the small step, in px as xterm takes fonts, and the `lineHeight` that makes one terminal row exactly
 * one line of `--cc-line-height-sm` (so a `rows` terminal shows that many rows, and rows line up with a CodeBlock's
 * lines). xterm sizes a cell as floor(ceil(char height × dpr) × lineHeight) device px; the half px rounds that to the
 * token's line. Whatever does not resolve (jsdom has no layout) is left out: xterm keeps its own default.
 */
function fontFor(element: Element): { fontFamily?: string; fontSize?: number; lineHeight?: number } {
  const fontSize = readTokenLength(element, '--cc-font-size-sm');
  const linePx = readTokenLength(element, '--cc-line-height-sm', 'line-height');
  // The token, else the box's own computed face (the box is set in the token too).
  const family = readTokenValue(element, '--cc-font-mono') || getComputedStyle(element).fontFamily;
  const sized = Number.isFinite(fontSize) && fontSize > 0;
  const dpr = element.ownerDocument.defaultView?.devicePixelRatio ?? 1;
  const deviceChar = sized && family !== '' ? Math.ceil(charHeight(element, family, fontSize) * dpr) : 0;
  const lineHeight =
    deviceChar > 0 && Number.isFinite(linePx) ? Math.max(1, (linePx * dpr + 0.5) / deviceChar) : Number.NaN;
  return {
    ...(family === '' ? {} : { fontFamily: family }),
    ...(sized ? { fontSize } : {}),
    ...(Number.isFinite(lineHeight) ? { lineHeight } : {}),
  };
}

/**
 * Forwards text inserted with no key held (`insertText` input events: an input method's commit, a phone keyboard's
 * suggestion or clipboard chip, dictation) to `onInput`, which xterm 6 drops in screen-reader mode. `target()` answers
 * the options while that applies (screen-reader mode on), else null: with it off, xterm forwards the text itself. A key
 * held when the text arrives means xterm's keydown/keypress or its composition helper (keyCode 229) sends it: the
 * same `_keyDownSeen` rule xterm uses, so nothing is sent twice. Listens on the terminal's box in the capture phase,
 * so xterm's own handlers on its textarea cannot hide the events.
 */
function forwardKeylessText(
  box: HTMLElement,
  target: () => Pick<TerminalEngineOptions, 'readOnly' | 'onInput'> | null,
): () => void {
  let keyHeld = false;
  const down = (): void => {
    keyHeld = true;
  };
  const up = (): void => {
    keyHeld = false;
  };
  const input = (event: Event): void => {
    if (!(event instanceof InputEvent) || event.inputType !== 'insertText' || event.isComposing || keyHeld) return;
    if (event.data === null || event.data === '') return;
    if (!(event.target instanceof HTMLTextAreaElement)) return;
    const current = target();
    if (current === null || current.readOnly) return;
    current.onInput(event.data);
  };
  box.addEventListener('keydown', down, true);
  box.addEventListener('keyup', up, true);
  // A key released outside (focus moved away while it was down) must not hold the next keyless text back.
  box.addEventListener('focusout', up, true);
  box.addEventListener('input', input, true);
  return () => {
    box.removeEventListener('keydown', down, true);
    box.removeEventListener('keyup', up, true);
    box.removeEventListener('focusout', up, true);
    box.removeEventListener('input', input, true);
  };
}

/** Opens a terminal in `host` (an element with a definite size). */
export function createTerminalEngine(host: HTMLElement, initial: TerminalEngineOptions): TerminalEngine {
  let options = initial;
  const os = currentOs();
  const mac = os === 'macos' || os === 'ios';
  XTerm.strings.tooMuchOutput = options.tooMuchOutput;
  XTerm.strings.promptLabel = options.label;
  const term = new XTerm({
    ...fontFor(host),
    theme: themeFor(host, options.readOnly),
    cursorBlink: false,
    cursorInactiveStyle: options.readOnly ? 'none' : 'outline',
    disableStdin: options.readOnly,
    screenReaderMode: options.screenReaderMode,
    scrollback: options.scrollback,
    allowProposedApi: false,
    linkHandler: {
      activate: (_event, uri) => {
        options.onLink(uri);
      },
      allowNonHttpProtocols: false,
    },
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(
    new WebLinksAddon((_event, uri) => {
      options.onLink(uri);
    }),
  );
  term.attachCustomKeyEventHandler((event) => {
    if (event.type !== 'keydown') return true;
    if (isCopyKey(event, mac)) {
      if (term.hasSelection()) options.onCopy(term.getSelection());
      // Without a selection the shortcut does nothing (Cmd+C), and Ctrl+Shift+C must not become ^C either.
      return false;
    }
    // Let the browser turn it into a paste event, which xterm reads as input.
    if (isPasteKey(event, mac)) return false;
    return true;
  });
  term.open(host);
  term.textarea?.setAttribute('aria-label', options.label);
  const dataListener = term.onData((data) => {
    if (!options.readOnly) options.onInput(data);
  });
  const stopKeylessText = forwardKeylessText(host, () => (options.screenReaderMode ? options : null));

  let size = { cols: 0, rows: 0 };
  let frame = 0;
  let fontSize = term.options.fontSize;
  const refit = (): void => {
    frame = 0;
    if (host.clientWidth === 0 || host.clientHeight === 0) return;
    const font = fontFor(host);
    if (font.fontSize !== undefined && font.fontSize !== fontSize) {
      fontSize = font.fontSize;
      term.options.fontSize = font.fontSize;
      if (font.lineHeight !== undefined) term.options.lineHeight = font.lineHeight;
    }
    fit.fit();
    if (term.cols !== size.cols || term.rows !== size.rows) {
      size = { cols: term.cols, rows: term.rows };
      options.onResize(size);
    }
  };
  const resizeObserver = new ResizeObserver(() => {
    if (frame === 0) frame = requestAnimationFrame(refit);
  });
  resizeObserver.observe(host);
  refit();

  const unwatchScheme = watchColorScheme(() => {
    term.options.theme = themeFor(host, options.readOnly);
  });

  return {
    write: (data) => {
      term.write(data);
    },
    clear: () => {
      term.clear();
    },
    focus: () => {
      term.focus();
    },
    selection: () => term.getSelection(),
    update: (next) => {
      const readOnlyChanged = next.readOnly !== options.readOnly;
      options = { ...options, ...next };
      term.options.disableStdin = next.readOnly;
      term.options.cursorInactiveStyle = next.readOnly ? 'none' : 'outline';
      term.options.screenReaderMode = next.screenReaderMode;
      term.options.scrollback = next.scrollback;
      term.textarea?.setAttribute('aria-label', next.label);
      if (readOnlyChanged) term.options.theme = themeFor(host, next.readOnly);
    },
    dispose: () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      unwatchScheme();
      stopKeylessText();
      dataListener.dispose();
      term.dispose();
    },
  };
}

/**
 * What Claude Code's sign-in terminal shows, read as plain text (2026-11-24). The sign-in card shows the link Claude Code printed and takes the code in a plain field
 * (./claude-terminal.ts writes it to the program); the terminal itself is only a fallback.
 *
 * A small line screen: the program's bytes go through it as a terminal would draw them (Claude Code's UI is Ink, which
 * redraws by moving the cursor up and erasing lines), with every escape sequence removed. An OSC 8 hyperlink's target
 * is kept (exact whatever the text's wrapping). A sequence or a URL split across two writes is held until it is whole:
 * a URL counts only once something follows it.
 *
 * Pure: no I/O, no clock. The submitted code never enters it (the program's own echo of it is cut from `lines`).
 */
import type { ClaudeSignInProgress } from '../../../src/api/contract/index.ts';

type Stage = ClaudeSignInProgress['stage'];
type Action = ClaudeSignInProgress['action'];

/** How many plain lines the card shows, and how long each may be. */
export const SHOWN_LINES = 6;
const SHOWN_LINE_CHARS = 300;
/** The screen keeps this many rows (older ones scroll away); the plain log this many characters. */
const MAX_ROWS = 400;
const MAX_LOG = 64_000;

/** A run of nothing but URL characters (RFC 3986 unreserved, reserved and `%`). */
const URL_ONLY = /^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/;
const URL_RUN = /https:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/g;
/** Anthropic's own sign-in pages: these win over any other https link the program prints. */
const OAUTH_HOST = /^https:\/\/([a-z0-9-]+\.)*(claude\.ai|claude\.com|anthropic\.com)(:\d+)?\//i;
const OAUTH_PATH = /\/oauth\/|authorize/i;

/** Claude Code's prompt for the code ("Paste code here if prompted > "). */
export const CODE_PROMPT = /paste\s+(the\s+)?(authentication\s+|authorization\s+)?code/i;
const SUCCESS =
  /(login|sign[- ]?in)\s+successful|successfully\s+(logged|signed)\s+in|logged\s+in\s+as|you('re| are)\s+(now\s+)?(logged|signed)\s+in/i;
/**
 * Before a code is sent, only a line that says the sign-in itself succeeded counts ("Login successful"): "You are
 * currently logged in as …" is a status, printed before the link when an account is signed in again.
 */
const SUCCESS_BEFORE_CODE = /(login|sign[- ]?in)\s+successful|successfully\s+(logged|signed)\s+in/i;
const SIGNED_OUT = /successfully\s+(logged|signed)\s+out|(logged|signed)\s+out(\s+successfully)?\b|not\s+logged\s+in/i;
const FAILURE =
  /oauth\s+error|invalid\s+(code|grant|request|authorization)|(login|sign[- ]?in)\s+failed|failed\s+to\s+(exchange|log\s*in|sign\s*in|authenticate)|authentication\s+failed|error:|expired/i;

/** A line that is nothing but code characters (what the person pasted, echoed back, even partly typed). */
const CODE_LINE = /^[A-Za-z0-9._~#=+/:-]+$/;

export function isOAuthUrl(url: string): boolean {
  return OAUTH_HOST.test(url) && OAUTH_PATH.test(url);
}

/** Trailing characters a URL in prose never ends with (a sentence's full stop, a closing bracket). */
const trimUrl = (url: string): string => url.replace(/[.,;:!?)\]'*]+$/, '');

interface Found {
  readonly url: string;
  readonly oauth: boolean;
}

/**
 * The width the sign-in's TTY starts at (./claude-terminal.ts), whatever the page asked: Claude Code's UI (Ink) wraps
 * its lines at the terminal's width, and its sign-in link is several hundred characters long. Wide, the link is printed
 * on one line. The page's terminal (the fallback) resizes it to its own width once it is shown.
 */
export const SIGN_IN_COLS = 1000;

/** Box-drawing characters (U+2500–U+257F): a border Ink draws around a box, never part of a link. */
const BOX_CHAR = /[\u2500-\u257f]/;
const EDGE_LEFT = /^[\s\u2500-\u257f]+/;
const EDGE_RIGHT = /[\s\u2500-\u257f]+$/;
/** How close to the terminal's width a row must reach to count as filled (a right padding of a few columns). */
const FULL_SLACK = 3;

/** Where a row's text ends (before trailing padding and a right border), and the border's column if it has one. */
function rowEdge(row: string): { readonly end: number; readonly border: number | null } {
  const trimmed = row.trimEnd();
  const last = trimmed.at(-1);
  if (last !== undefined && BOX_CHAR.test(last))
    return { end: trimmed.slice(0, -1).trimEnd().length, border: trimmed.length - 1 };
  return { end: trimmed.length, border: null };
}

/**
 * The sign-in link in `rows` (the screen's lines, top to bottom). A URL the program wrapped itself is joined back: it
 * reaches the end of its row's text, that row is filled (to the terminal's width `cols`, or to the right border of a
 * box that continues on the next row at the same column), and the next row's text, borders and padding stripped, is
 * one unbroken run of URL characters. `terminatedAtEnd`: whether the screen's last row is finished; a URL running to the
 * very end of an unfinished stream is not counted yet. `links`: OSC 8 targets, oldest first. The LATEST Anthropic OAuth
 * link wins (a hyperlink's target over printed text), then the latest other https link.
 */
export function findUrl(
  rows: readonly string[],
  terminatedAtEnd: boolean,
  links: readonly string[] = [],
  cols: number = SIGN_IN_COLS,
): Found | null {
  const printed: Found[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index] ?? '';
    for (const match of row.matchAll(URL_RUN)) {
      let url = match[0];
      let end = match.index + url.length;
      let at = index;
      while (at + 1 < rows.length) {
        const edge = rowEdge(rows[at] ?? '');
        if (end < edge.end) break; // text follows the URL on its row
        const nextRow = rows[at + 1] ?? '';
        const filled =
          edge.end >= cols - FULL_SLACK || (edge.border !== null && rowEdge(nextRow).border === edge.border);
        if (!filled) break;
        const next = nextRow.replace(EDGE_LEFT, '').replace(EDGE_RIGHT, '');
        if (next === '' || !URL_ONLY.test(next) || next.startsWith('https://')) break;
        url += next;
        at += 1;
        end = rowEdge(nextRow).end;
      }
      const last = at === rows.length - 1;
      if (last && !terminatedAtEnd && end >= (rows[at] ?? '').length) continue; // more may still come
      const clean = trimUrl(url);
      if (clean.length > 'https://'.length) printed.push({ url: clean, oauth: isOAuthUrl(clean) });
    }
  }
  const targets = links.filter((url) => url.startsWith('https://')).map((url) => ({ url, oauth: isOAuthUrl(url) }));
  const latest = (list: readonly Found[], oauth: boolean): Found | undefined =>
    list.findLast((found) => found.oauth === oauth);
  return latest(targets, true) ?? latest(printed, true) ?? latest(targets, false) ?? latest(printed, false) ?? null;
}

/** A character a terminal draws: not a C0 or C1 control, not DEL. */
function printable(char: string): boolean {
  const code = char.charCodeAt(0);
  return code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code < 0xa0);
}

/** Erases the code the person sent from a line Claude Code echoed it in (its prompt, then what was typed). */
function withoutInput(line: string): string {
  const prompt = CODE_PROMPT.exec(line);
  if (prompt === null) return line;
  const marker = line.indexOf('>', prompt.index);
  const cut = marker === -1 ? prompt.index + prompt[0].length : marker + 1;
  return line.slice(0, cut).trimEnd();
}

/** What is kept once the program has ended: the answer, with the screen and its log let go of. */
interface Final {
  readonly stage: Stage;
  readonly lines: readonly string[];
  readonly promptSeen: boolean;
}

/** The screen: rows of plain text and a cursor, drawn as a terminal draws them. */
export class SignInScreen {
  readonly #action: Action;
  #cols: number;
  #rows: string[] = [''];
  #row = 0;
  #col = 0;
  /** An escape sequence (or a UTF-8 tail) cut by the end of a write, held until the next one. */
  #pending = '';
  /** Every printable character in order (redraws and all): what success and failure are read from. */
  #log = '';
  /** Where the log stood when the code was sent: only what follows counts as its answer. */
  #submittedAt: number | null = null;
  /** The code is being typed: a line that looks like one is masked from `lines` from the first character on. */
  #sending = false;
  /** OSC 8 targets, oldest first (a clear of the screen forgets them). */
  #links: string[] = [];
  #final: Final | null = null;
  #url: string | null = null;
  #exited = false;
  #exitCode: number | null = null;

  constructor(action: Action, cols: number = SIGN_IN_COLS) {
    this.#action = action;
    this.#cols = cols;
  }

  /** The TTY was resized (the page's terminal was shown): rows are filled at this width from now on. */
  resize(cols: number): void {
    this.#cols = cols;
  }

  /** Feeds a chunk of the program's output. */
  write(chunk: string): void {
    if (this.#final !== null) return;
    const text = this.#pending + chunk;
    this.#pending = '';
    let index = 0;
    while (index < text.length) {
      const char = text[index] ?? '';
      if (char === '\u001b') {
        const used = this.#escape(text, index);
        if (used === 0) {
          this.#pending = text.slice(index);
          break;
        }
        index += used;
        continue;
      }
      index += 1;
      if (char === '\r') this.#col = 0;
      else if (char === '\n') this.#newline();
      else if (char === '\b') this.#col = Math.max(0, this.#col - 1);
      else if (char === '\t') this.#put('    ');
      else if (printable(char)) this.#put(char);
    }
    this.#refreshUrl();
  }

  /**
   * The program ended: its answer is kept, and the screen and its log (which may hold Claude Code's echo of the code)
   * are let go of.
   */
  exit(code: number | null): void {
    if (this.#final !== null) return;
    this.#exited = true;
    this.#exitCode = code;
    this.#refreshUrl();
    this.#final = { stage: this.stage, lines: this.lines(), promptSeen: this.promptSeen };
    this.#log = '';
    this.#rows = [''];
    this.#row = 0;
    this.#col = 0;
    this.#pending = '';
    this.#links = [];
  }

  /** The code is about to be typed: from now on a line that looks like a code is masked. */
  sending(): void {
    this.#sending = true;
  }

  /** The code was written to the program (the log offset its answer is read from). */
  submitted(): void {
    this.#sending = true;
    this.#submittedAt = this.#log.length;
  }

  get exited(): boolean {
    return this.#exited;
  }

  get exitCode(): number | null {
    return this.#exitCode;
  }

  get promptSeen(): boolean {
    return this.#final?.promptSeen ?? CODE_PROMPT.test(this.#log);
  }

  get url(): string | null {
    return this.#url;
  }

  get stage(): Stage {
    if (this.#final !== null) return this.#final.stage;
    const answer = this.#submittedAt === null ? '' : this.#log.slice(this.#submittedAt);
    if (this.#action === 'sign-out') {
      if (SIGNED_OUT.test(this.#log) && !FAILURE.test(this.#log)) return 'signed-out';
      if (!this.#exited) return 'starting';
      return this.#exitCode === 0 ? 'signed-out' : 'failed';
    }
    if (this.#submittedAt !== null) {
      if (SUCCESS.test(answer)) return 'signed-in';
      if (FAILURE.test(answer)) return 'failed';
      if (!this.#exited) return 'checking';
      return this.#exitCode === 0 ? 'signed-in' : 'failed';
    }
    // Ended before a code: exit 0 is a sign-in that finished without one (a browser on this machine completed it).
    if (this.#exited) return this.#exitCode === 0 ? 'signed-in' : 'failed';
    // Only a success line after the last prompt for a code counts: a status before the link is not an answer.
    if (SUCCESS_BEFORE_CODE.test(this.#log.slice(this.#lastPromptAt()))) return 'signed-in';
    return this.#url !== null || this.promptSeen ? 'waiting-for-code' : 'starting';
  }

  /** The last few non-empty lines, plain, with any code the program echoed cut away. */
  lines(): readonly string[] {
    if (this.#final !== null) return this.#final.lines;
    const sent = this.#sending || this.#submittedAt !== null;
    const url = this.#url;
    return (
      this.#rows
        // The link is shown on its own: the rows it was wrapped over (its short last piece too) are not repeated.
        .filter((row) => {
          const text = row.replace(EDGE_LEFT, '').replace(EDGE_RIGHT, '');
          return url === null || !url.includes(text) || text.length < (URL_ONLY.test(text) ? 2 : 16);
        })
        .map((row) => withoutInput(row.trimEnd()))
        .filter((row) => row.trim() !== '')
        // Claude Code may echo the code on a line of its own: once it is being sent, such a line shows as dots.
        .map((row) => (sent && CODE_LINE.test(row.trim()) && !row.includes('://') ? '••••••••' : row))
        .slice(-SHOWN_LINES)
        .map((row) => (row.length > SHOWN_LINE_CHARS ? `${row.slice(0, SHOWN_LINE_CHARS - 1)}…` : row))
    );
  }

  /** Whether Claude Code is still asking for Enter after its success line ("Press Enter to continue"). */
  get wantsEnterAfterSuccess(): boolean {
    return (
      !this.#exited && this.stage === 'signed-in' && /press\s+enter/i.test(this.#log.slice(this.#submittedAt ?? 0))
    );
  }

  /** Where the log's last prompt for a code begins (0 when there is none). */
  #lastPromptAt(): number {
    let at = 0;
    for (const match of this.#log.matchAll(new RegExp(CODE_PROMPT.source, 'gi'))) at = match.index;
    return at;
  }

  #refreshUrl(): void {
    const lastRowDone = this.#exited || this.#col === 0 || (this.#rows[this.#row] ?? '').length > this.#col;
    const found = findUrl(this.#rows, lastRowDone, this.#links, this.#cols);
    if (found === null) return;
    const current = this.#url;
    // An OAuth link, once seen, is replaced only by another OAuth link (a new one, or a redraw), never by a later
    // plain one, and never by a piece of itself (a redraw at a narrower width whose rows could not be joined back).
    if (current !== null && isOAuthUrl(current) && (!found.oauth || current.startsWith(found.url))) return;
    this.#url = found.url;
  }

  #put(text: string): void {
    const row = this.#rows[this.#row] ?? '';
    const padded = row.length < this.#col ? row + ' '.repeat(this.#col - row.length) : row;
    this.#rows[this.#row] = padded.slice(0, this.#col) + text + padded.slice(this.#col + text.length);
    this.#col += text.length;
    this.#log += text;
    if (this.#log.length > MAX_LOG) {
      const drop = this.#log.length - MAX_LOG;
      this.#log = this.#log.slice(drop);
      if (this.#submittedAt !== null) this.#submittedAt = Math.max(0, this.#submittedAt - drop);
    }
  }

  #newline(): void {
    this.#log += '\n';
    this.#row += 1;
    this.#col = 0;
    if (this.#row >= this.#rows.length) this.#rows.push('');
    if (this.#rows.length > MAX_ROWS) {
      this.#rows.shift();
      this.#row -= 1;
    }
  }

  /** One escape sequence at `index`: how many characters it took, or 0 when it is cut off at the end. */
  #escape(text: string, index: number): number {
    const kind = text[index + 1];
    if (kind === undefined) return 0;
    if (kind === '[') {
      // After ESC [: parameters, intermediates, one final byte.
      const match = /^([0-9;?<>=!]*)[ -/]*([@-~])/.exec(text.slice(index + 2, index + 66));
      if (match === null) return /^[0-9;?<>=!]*[ -/]*$/.test(text.slice(index + 2)) ? 0 : 2;
      this.#csi(match[1] ?? '', match[2] ?? '');
      return 2 + match[0].length;
    }
    if (kind === ']' || kind === 'P' || kind === '_' || kind === '^') {
      // OSC (and DCS/APC/PM): to BEL or ST. An OSC 8 hyperlink's target is kept.
      const rest = text.slice(index + 2);
      const bel = rest.indexOf('\u0007');
      const st = rest.indexOf('\u001b\\');
      const ends = [bel, st].filter((at) => at !== -1);
      if (ends.length === 0) return rest.length > 8192 ? text.length - index : 0;
      const end = Math.min(...ends);
      const body = rest.slice(0, end);
      if (kind === ']') {
        const link = /^8;[^;]*;(.*)$/s.exec(body);
        const target = link?.[1] ?? '';
        if (target.startsWith('https://')) {
          // The latest counts: a target seen again moves to the end.
          this.#links = [...this.#links.filter((seen) => seen !== target), target];
        }
      }
      return 2 + end + (end === st ? 2 : 1);
    }
    if (kind === '(' || kind === ')' || kind === '#') return text.length - index < 3 ? 0 : 3;
    return 2; // ESC 7, ESC 8, ESC =, ESC >, ESC c …
  }

  #csi(params: string, final: string): void {
    if (params.startsWith('?')) return; // private modes (cursor shown, bracketed paste …): nothing drawn
    const numbers = params.split(';').map((part) => (part === '' ? NaN : Number(part)));
    const first = Number.isNaN(numbers[0] ?? NaN) ? 1 : (numbers[0] ?? 1);
    const row = this.#rows[this.#row] ?? '';
    switch (final) {
      case 'A':
        this.#row = Math.max(0, this.#row - first);
        break;
      case 'B':
      case 'E':
        for (let step = 0; step < first; step += 1) {
          this.#row += 1;
          if (this.#row >= this.#rows.length) this.#rows.push('');
        }
        if (final === 'E') this.#col = 0;
        break;
      case 'F':
        this.#row = Math.max(0, this.#row - first);
        this.#col = 0;
        break;
      case 'C':
        this.#col += first;
        break;
      case 'D':
        this.#col = Math.max(0, this.#col - first);
        break;
      case 'G':
        this.#col = Math.max(0, first - 1);
        break;
      case 'H':
      case 'f': {
        // Absolute rows count from the top of what is still on the screen (its last 200 rows at most).
        const top = Math.max(0, this.#rows.length - 200);
        this.#row = top + Math.max(0, first - 1);
        while (this.#row >= this.#rows.length) this.#rows.push('');
        const column = numbers[1];
        this.#col = column === undefined || Number.isNaN(column) ? 0 : Math.max(0, column - 1);
        break;
      }
      case 'K': {
        const mode = Number.isNaN(numbers[0] ?? NaN) ? 0 : numbers[0];
        if (mode === 2) this.#rows[this.#row] = '';
        else if (mode === 1) this.#rows[this.#row] = ' '.repeat(this.#col) + row.slice(this.#col);
        else this.#rows[this.#row] = row.slice(0, this.#col);
        break;
      }
      case 'J': {
        const mode = Number.isNaN(numbers[0] ?? NaN) ? 0 : numbers[0];
        if (mode === 2 || mode === 3) {
          // A cleared screen: what it showed, links included, is gone (a new sign-in prints its own).
          this.#links = [];
          this.#rows = [''];
          this.#row = 0;
          this.#col = 0;
        } else if (mode === 0) {
          this.#rows[this.#row] = row.slice(0, this.#col);
          this.#rows.length = this.#row + 1;
        }
        break;
      }
      default:
        break; // colours (m) and the rest draw nothing
    }
  }
}

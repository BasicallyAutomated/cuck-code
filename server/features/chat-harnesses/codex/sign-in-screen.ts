/**
 * What Codex's own sign-in terminal shows, read as plain text (pure): the page's proxy of `codex login --device-auth`
 * (./sign-in.ts). Codex's device-code screen (codex-rs/login, 0.171.0) prints a link and a one-time code, and signs in
 * by itself once the person enters that code on OpenAI's page; nothing is typed back into the terminal:
 *
 *   Follow these steps to sign in with ChatGPT using device code authorization:
 *   1. Open this link in your browser and sign in to your account
 *      https://auth.openai.com/codex/device
 *   2. Enter this one-time code (expires in 15 minutes)
 *      ABCD-1234
 *   Continue only if you started this login in Codex. If a website or another person gave you this code, cancel.
 *   …
 *   Successfully logged in
 *
 * So the card shows the link and the code (`deviceCode`), and waits: there is no code to paste here. Stages, in
 * Claude Code's sign-in words (src/api/contract/accounts.ts `ClaudeSignInProgress`): `starting` until the link and code
 * are whole, `waiting-for-code` while the person enters the code there, `signed-in` / `signed-out` when Codex says so,
 * `failed` when it ends without that.
 */
import type { ClaudeSignInProgress } from '../../../../src/api/contract/index.ts';

type Stage = ClaudeSignInProgress['stage'];

/** ANSI escapes (CSI, OSC up to BEL or ST) and other control characters but newlines. */
const ESCAPES =
  // eslint-disable-next-line no-control-regex -- matching a terminal's escape and control characters is the point
  /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]|[\u0000-\u0008\u000b-\u001f\u007f]/g;
const URL_SHAPE = /https:\/\/[^\s"'<>]+/g;
/** A device code as OpenAI shows one: groups of capital letters and digits joined by hyphens (`ABCD-1234`). */
const CODE_SHAPE = /\b([A-Z0-9]{3,8}(?:-[A-Z0-9]{3,8})+)\b/;
const SIGNED_IN = /successfully logged in|logged in using/i;
const SIGNED_OUT = /successfully logged out|not logged in/i;
const FAILED = /\berror\b|failed|expired|denied|timed out/i;
const MAX_LINES = 8;

export class CodexSignInScreen {
  readonly #action: 'sign-in' | 'sign-out';
  #text = '';
  #exited = false;
  #exitCode: number | null = null;

  constructor(action: 'sign-in' | 'sign-out') {
    this.#action = action;
  }

  /** A chunk of the program's output. */
  write(chunk: string): void {
    this.#text = (this.#text + chunk.replace(/\r\n?/g, '\n')).slice(-64 * 1024);
  }

  exit(code: number | null): void {
    this.#exited = true;
    this.#exitCode = code;
  }

  get exited(): boolean {
    return this.#exited;
  }

  #plain(): string {
    return this.#text.replace(ESCAPES, '');
  }

  /** The verification link Codex printed (OpenAI's own page wins over any other https link), or null. */
  get url(): string | null {
    const links = [...this.#plain().matchAll(URL_SHAPE)].map((match) => match[0].replace(/[.,)]+$/, ''));
    return links.find((link) => link.startsWith('https://auth.openai.com/')) ?? links[0] ?? null;
  }

  /** The one-time code the person enters on OpenAI's page, once Codex printed it after its link. */
  get deviceCode(): string | null {
    const text = this.#plain();
    const after = text.slice(Math.max(0, text.search(/one-time code|enter (this|the) code/i)));
    return CODE_SHAPE.exec(after)?.[1] ?? null;
  }

  get stage(): Stage {
    const text = this.#plain();
    if (this.#action === 'sign-out') {
      if (SIGNED_OUT.test(text)) return 'signed-out';
      return this.#exited ? (this.#exitCode === 0 ? 'signed-out' : 'failed') : 'starting';
    }
    if (SIGNED_IN.test(text)) return 'signed-in';
    if (this.#exited || text.split('\n').some((line) => FAILED.test(line))) return 'failed';
    return this.url !== null && this.deviceCode !== null ? 'waiting-for-code' : 'starting';
  }

  get exitCode(): number | null {
    return this.#exitCode;
  }

  /** The last few plain lines of the screen (the code included: it is shown to be typed there, not a secret here). */
  lines(): string[] {
    return this.#plain()
      .split('\n')
      .map((line) => line.trimEnd())
      .filter((line) => line.trim() !== '')
      .slice(-MAX_LINES);
  }
}

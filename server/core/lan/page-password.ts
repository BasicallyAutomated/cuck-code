/**
 * The page's own "Change password" (2026-11-19): `POST /__lan/password` on the LAN gateway (gateway.ts). It is
 * the ONE exception to the rule that a page signed in by password never controls its door, and it is narrow on
 * purpose (docs/architecture/lan-page.md › The page's own "Change password"):
 *  - it changes the password and nothing else: never off, never "no password", never the interface or plain HTTP.
 *    Everything under `/v1/lan` stays refused (`isControlPath`);
 *  - it needs a signed-in cookie AND the current password, checked against the stored hash inside the controller's
 *    serialised section (a change from the desktop cannot slip between the check and the write);
 *  - the Origin must be this page (a browser sends one on every POST), and the body JSON, which a cross-site form
 *    cannot send;
 *  - a wrong current password counts toward the same per-address lockout as the sign-in (five, then a minute);
 *  - the new password follows Settings' rules (8 to 200 characters, typed twice). It is stored as set in the app
 *    (`passwordSource: 'app'`), so a served instance's start-up password never overwrites it at the next start;
 *  - after the change every OTHER signed-in browser is signed out; the one that changed it stays in.
 *
 * Every answer is JSON: `{ changed: true, signedOut }`, or `{ error: <PagePasswordRefusal> }`. Nothing here ever
 * logs or answers a password.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from './password.ts';

/** Why a change was refused (the page's copy names each: src/copy/en/local-mode.ts › network.page). */
export type PagePasswordRefusal =
  | 'wrong-origin'
  | 'json-required'
  | 'no-password'
  | 'signed-out'
  | 'locked'
  | 'too-large'
  | 'invalid'
  | 'wrong-password'
  | 'password-length'
  | 'mismatch'
  | 'failed';

const STATUS: Readonly<Record<PagePasswordRefusal, number>> = {
  'wrong-origin': 403,
  'json-required': 415,
  'no-password': 409,
  'signed-out': 401,
  locked: 429,
  'too-large': 413,
  invalid: 400,
  'wrong-password': 401,
  'password-length': 400,
  mismatch: 400,
  failed: 500,
};

/**
 * What the controller answers (it checks the current password under its own lock): stored, the current password
 * right but nothing asked to store (`password: null`), or why not.
 */
export type PagePasswordOutcome = 'changed' | 'verified' | 'wrong-password' | 'no-password';

/** A change the page asks for. */
export interface PagePasswordChange {
  readonly current: string;
  /** The new password, already within the rules; null only checks the current one. */
  readonly password: string | null;
  /** The address asking (for the log and the audit entry). */
  readonly peer: string;
}

export interface PagePasswordDeps {
  /**
   * Whether a password is stored right now (no password: there is nothing to change from the page). Once the page
   * signs in by account (accounts plan, phase 1) that is the account's, always set.
   */
  readonly passwordSet: () => boolean | Promise<boolean>;
  /** The key of the valid sign-in this request carries, or null (sessions.ts). */
  readonly sessionOf: (req: IncomingMessage) => Promise<string | null>;
  readonly readBody: (req: IncomingMessage) => Promise<string | null>;
  /** The per-address lockout the sign-in uses (gateway.ts). */
  readonly lockedOut: (peer: string) => boolean;
  readonly failed: (peer: string) => void;
  readonly succeeded: (peer: string) => void;
  /** Checks the current password and stores the new one (controller.ts `changeFromPage`). */
  readonly change: (change: PagePasswordChange) => Promise<PagePasswordOutcome>;
  /** Signs out every sign-in but `keep`; answers how many. */
  readonly revokeOthers: (keep: string) => Promise<number>;
  readonly headers: Readonly<Record<string, string>>;
}

/** The body's three fields, or null when it is not `{ current, password, confirm }` with strings. */
export function parseChange(raw: string): { current: string; password: string; confirm: string } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { current, password, confirm } = parsed as Record<string, unknown>;
  if (typeof current !== 'string' || typeof password !== 'string' || typeof confirm !== 'string') return null;
  return { current, password, confirm };
}

/** Whether the request's Origin names this page. Unlike the sign-in form, `null` and a missing Origin are refused. */
export function sameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (origin === undefined || origin === 'null' || host === undefined) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function changePagePassword(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PagePasswordDeps,
): Promise<void> {
  const answer = (status: number, body: object) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...deps.headers });
    res.end(JSON.stringify(body));
  };
  const refuse = (code: PagePasswordRefusal) => {
    answer(STATUS[code], { error: code });
  };
  if (!sameOrigin(req.headers.origin, req.headers.host)) {
    refuse('wrong-origin');
    return;
  }
  if (!(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
    refuse('json-required');
    return;
  }
  if (!(await deps.passwordSet())) {
    refuse('no-password');
    return;
  }
  const session = await deps.sessionOf(req);
  if (session === null) {
    refuse('signed-out');
    return;
  }
  const peer = req.socket.remoteAddress ?? '?';
  if (deps.lockedOut(peer)) {
    refuse('locked');
    return;
  }
  const raw = await deps.readBody(req);
  if (raw === null) {
    refuse('too-large');
    return;
  }
  const body = parseChange(raw);
  if (body === null) {
    refuse('invalid');
    return;
  }
  const valid = body.password.length >= MIN_PASSWORD_LENGTH && body.password.length <= MAX_PASSWORD_LENGTH;
  const matches = body.password === body.confirm;
  // The current password is checked first, every time: a guess sent with a bad new password still counts. A new
  // password that breaks the rules is never hashed or stored (`password: null` only checks the current one).
  const outcome: PagePasswordOutcome =
    body.current.length === 0 || body.current.length > MAX_PASSWORD_LENGTH
      ? 'wrong-password'
      : await deps.change({ current: body.current, password: valid && matches ? body.password : null, peer });
  if (outcome === 'no-password') {
    refuse('no-password');
    return;
  }
  if (outcome === 'wrong-password') {
    deps.failed(peer);
    refuse('wrong-password');
    return;
  }
  deps.succeeded(peer);
  if (outcome === 'verified') {
    refuse(valid ? 'mismatch' : 'password-length');
    return;
  }
  answer(200, { changed: true, signedOut: await deps.revokeOthers(session) });
}

/**
 * The person's own press (hub API 2.3, docs/architecture/app-link-23.md › Who may press): what makes an Approve or a
 * Publish on a hub card the PERSON's, and not a session's.
 *
 * The launch token is no proof: it sits in the app folder's attach file (core/app-folder/attach.ts), which any process
 * of this user can open, including a session's own Bash (a Claude Code run, or a native one running unsandboxed). So a
 * press must also carry this process's press key, made at random here, kept in memory only and handed to exactly two
 * holders:
 *  - the desktop app's window: the engine says it ONCE on the app's own pipe (`engine-press key=<hex>`, before
 *    `engine-ready`; read by src-tauri/src/engine.rs and handed to the window over IPC, never stored);
 *  - the LAN gateway (core/lan/gateway.ts, this process): it adds the key to a request only when the page is signed in
 *    with the page password (a session cookie), never for a loopback peer without one and never on an open page.
 * It is never written to a file, the environment, a log or a URL. A client of this machine without it (the CLI, a
 * browser on an open LAN page, a script holding the token) can read a card and cannot press it: the person presses in
 * the app's window, on the signed-in page, or at the hub (its inbox, its approve page, its Code tab).
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { PERSON_PRESS_HEADER } from '../../../src/api/worker/local-engine.ts';

export { PERSON_PRESS_HEADER };

const KEY = randomBytes(32).toString('hex');

/** The line the engine says on the desktop app's pipe, once, before `engine-ready`. */
export const personPressLine = (): string => `engine-press key=${KEY}`;

/** The header a trusted forwarder of this process (the LAN gateway) adds for a signed-in page. */
export const personPressHeaders = (): Record<string, string> => ({ [PERSON_PRESS_HEADER]: KEY });

/** Whether `headers` carry this process's press key (compared in constant time). */
export function carriesPersonPress(headers: IncomingHttpHeaders): boolean {
  const value = headers[PERSON_PRESS_HEADER];
  if (typeof value !== 'string' || value.length !== KEY.length) return false;
  return timingSafeEqual(Buffer.from(value), Buffer.from(KEY));
}

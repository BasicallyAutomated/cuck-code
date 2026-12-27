/**
 * The server session the desktop app keeps (docs/recipes/connect-the-desktop-app-to-a-server.md): the server's own
 * sign-in cookie (`cuck_lan`, server/core/lan/gateway.ts), never the password. One line in a file only the person
 * can read (0600, in the app's data folder, beside the engine's own 0600 attach file), so the app stays signed in
 * across launches until the server forgets the session (it holds sessions in memory: a server restart signs
 * everyone out) or the person disconnects.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** What a session value may be: the gateway's cookie value is 32 random bytes as base64url. */
const SESSION = /^[A-Za-z0-9_-]{16,200}$/;

/** Whether `value` looks like the gateway's session cookie value (anything else is never stored or sent). */
export const isSessionValue = (value: string): boolean => SESSION.test(value);

/** The stored session, or null (no file, unreadable, or not a session value). */
export function readSession(file: string): string | null {
  try {
    const value = readFileSync(file, 'utf8').trim();
    return isSessionValue(value) ? value : null;
  } catch {
    return null;
  }
}

/** Stores the session, owner-only, atomically (a half-written file is never read). */
export function writeSession(file: string, value: string): void {
  if (!isSessionValue(value)) throw new Error('not a session value');
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, `${value}\n`, { mode: 0o600 });
  // The mode of a file that already existed is not changed by writeFileSync.
  chmodSync(temporary, 0o600);
  renameSync(temporary, file);
}

/** Forgets the session (disconnect, or the server refused it). */
export function deleteSession(file: string): void {
  rmSync(file, { force: true });
}

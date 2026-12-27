/**
 * Where the session is, named for the header and the terminal's window title: the window title
 * (`cuck — ~/projects/acme/api — ssh build-box`, OSC 2, the earlier title pushed and popped back on exit), the
 * project as the header and status bar call it (`acme/api`: the git remote's owner and name, else the folder's
 * name), the server (`mock`, `local`, or the server's host) and the version (`0.1`).
 */
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { say } from '../copy.ts';
import { MOCK_SERVER } from '../connect.ts';

type Env = Readonly<Record<string, string | undefined>>;

/** Saves the terminal's title on its stack (xterm window ops; terminals without them ignore it). */
export const TITLE_PUSH = '\u001B[22;2t';
/** Puts the saved title back. */
export const TITLE_POP = '\u001B[23;2t';

/** The escape that sets the window title (control characters dropped, so a folder name cannot end it early). */
export function titleEscape(title: string): string {
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  return `\u001B]2;${title.replaceAll(/[\u0000-\u001F\u007F]/g, '')}\u0007`;
}

/** `~`-relative when the folder is under the home folder. */
export function homeRelative(folder: string, home: string): string {
  if (home === '') return folder;
  if (folder === home) return '~';
  const inside = path.relative(home, folder);
  return inside.startsWith('..') || path.isAbsolute(inside) ? folder : `~/${inside.split(path.sep).join('/')}`;
}

/** The window title: the command, the folder, and the host when the session runs over SSH. */
export function windowTitle(
  cwd: string,
  env: Env = process.env,
  home: string = os.homedir(),
  host: string = os.hostname(),
): string {
  const where = homeRelative(cwd, home);
  const ssh = (env['SSH_CONNECTION'] ?? '') !== '' || (env['SSH_TTY'] ?? '') !== '';
  return ssh
    ? say('tui.titleSsh', { path: where, host: host.split('.')[0] ?? host })
    : say('tui.title', { path: where });
}

/** `owner/name` from a git remote's address (`git@host:owner/name.git`, `https://host/owner/name`), or null. */
export function remoteName(url: string): string | null {
  const trimmed = url
    .trim()
    .replace(/\.git$/, '')
    .replace(/\/+$/, '');
  const scp = /^[^/@\s]+@[^:/\s]+:(.+)$/.exec(trimmed);
  let route: string | null = scp?.[1] ?? null;
  if (route === null) {
    try {
      const parsed = new URL(trimmed);
      route = parsed.host === '' ? null : parsed.pathname;
    } catch {
      route = null;
    }
  }
  if (route === null) return null;
  const segments = route.split('/').filter((segment) => segment !== '');
  return segments.length >= 2 ? segments.slice(-2).join('/') : (segments[0] ?? null);
}

/** The project's name: its git remote's `owner/name` when it has one on a host, else the folder's name. */
export function projectLabel(root: string, timeoutMs = 1_500): Promise<string> {
  const fallback = path.basename(root) || root;
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-C', root, 'config', '--get', 'remote.origin.url'],
      { timeout: timeoutMs, windowsHide: true },
      (error, stdout) => {
        resolve(error === null ? (remoteName(stdout) ?? fallback) : fallback);
      },
    );
  });
}

/** The server as the header names it: `mock`, `local`, or the server's host. */
export function serverLabel(server: string): string {
  if (server === MOCK_SERVER) return server;
  try {
    return new URL(server).host || server;
  } catch {
    return server;
  }
}

/** `0.1.0` → `0.1` (a patch of 0 is dropped); any other version as it is. */
export function shortVersion(version: string): string {
  return version.replace(/^(\d+\.\d+)\.0$/, '$1');
}

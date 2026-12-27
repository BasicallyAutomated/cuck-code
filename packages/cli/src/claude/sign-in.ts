/**
 * `<command> claude sign-in` and `<command> claude status` (A4e.5, A4h.5; docs/w0/A0.7): signing a Claude account in
 * once, and saying whether it is, WITHOUT this CLI ever touching the sign-in itself.
 *
 *  - `sign-in` runs Claude Code's OWN login (`claude auth login --claudeai`) in this terminal, under the account's
 *    own config folder (`CLAUDE_CONFIG_DIR`), with every other way to sign in removed. The person signs in through
 *    Anthropic's flow themselves; nothing of it passes through this CLI or the server (the terminal is theirs).
 *  - `status` asks Claude Code itself (`claude auth status --json`) under that folder and keeps ONLY its `loggedIn`
 *    yes or no; nothing in the folder is opened. No `claude` (its `--version` fails) is said plainly.
 *
 * The folder is the launcher's (`accountFolder`), or `--folder <path>`: the one a server's sessions use, which the
 * server's Settings › Claude Code accounts names for that account.
 */
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { CliError, EXIT, type ExitCode } from '../exit.ts';
import { sayClaude } from './copy.ts';
import { defaultSpawn, ensureFolder, launchEnv, type SpawnFn } from './launcher.ts';

type Env = Readonly<Record<string, string | undefined>>;

export const LOGIN_ARGS: readonly string[] = ['auth', 'login', '--claudeai'];
export const STATUS_ARGS: readonly string[] = ['auth', 'status', '--json'];

export interface SignInDeps {
  readonly env: Env;
  readonly binary?: string;
  readonly stdout: { write(text: string): unknown };
  /** Test seams; the command never sets them. */
  readonly spawn?: SpawnFn;
  readonly environment?: (env: Env, folder: string) => Record<string, string>;
}

/** A folder from `--folder`: absolute, a plain folder (a link could be another account's sign-in), 0700. */
export async function givenFolder(folder: string): Promise<string> {
  if (!path.isAbsolute(folder)) throw new CliError(EXIT.usage, sayClaude('errors.folderNotAbsolute', { folder }));
  try {
    await ensureFolder(folder);
  } catch {
    throw new CliError(EXIT.usage, sayClaude('errors.folderNotPlain', { folder }));
  }
  return folder;
}

const run = (child: ChildProcess, binary: string): Promise<number | null> =>
  new Promise((resolve, reject) => {
    child.once('error', (error: NodeJS.ErrnoException) => {
      reject(
        error.code === 'ENOENT'
          ? new CliError(EXIT.failed, sayClaude('errors.notInstalled', { binary }))
          : new CliError(EXIT.failed, error.message),
      );
    });
    child.once('close', (code) => {
      resolve(code);
    });
  });

/** Claude Code's own login in this terminal, under `folder` (created owner-only first). */
export async function signInClaude(folder: string, label: string, deps: SignInDeps): Promise<ExitCode> {
  await ensureFolder(folder);
  const binary = deps.binary ?? 'claude';
  deps.stdout.write(`${sayClaude('signIn.starting', { account: label })}\n`);
  const child = (deps.spawn ?? defaultSpawn)(binary, LOGIN_ARGS, {
    cwd: folder,
    env: (deps.environment ?? launchEnv)(deps.env, folder),
    stdio: 'inherit',
  });
  const code = await run(child, binary);
  if (code !== 0) throw new CliError(EXIT.failed, sayClaude('signIn.failed', { account: label }));
  deps.stdout.write(`${sayClaude('signIn.done', { account: label })}\n`);
  return EXIT.ok;
}

/** `claude --version`'s version, or null when there is no `claude` here. */
export async function claudeVersion(deps: Pick<SignInDeps, 'env' | 'binary' | 'spawn'>): Promise<string | null> {
  const env: Record<string, string> = {};
  for (const name of ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'LANG', 'TMPDIR', 'TEMP', 'TMP']) {
    const value = deps.env[name];
    if (value !== undefined) env[name] = value;
  }
  const child = (deps.spawn ?? defaultSpawn)(deps.binary ?? 'claude', ['--version'], {
    env,
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 15_000,
    windowsHide: true,
  });
  let out = '';
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => (out += chunk));
  const code = await run(child, deps.binary ?? 'claude').catch(() => null);
  const version = /\d+\.\d+\.\d+[\w.+-]*/.exec(out)?.[0];
  return code === 0 && version !== undefined ? version : null;
}

/** Claude Code's own `auth status --json`, reduced at once to its `loggedIn`. */
export function loggedInOf(output: string): boolean | null {
  try {
    const parsed: unknown = JSON.parse(output);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const value = (parsed as { readonly loggedIn?: unknown }).loggedIn;
    return typeof value === 'boolean' ? value : null;
  } catch {
    return null;
  }
}

export type SignedIn = 'signed-in' | 'not-signed-in' | 'unknown';

/** Whether Claude Code is signed in under `folder`: its own answer, never a look at the folder's contents. */
export async function signedInState(folder: string, deps: SignInDeps): Promise<SignedIn> {
  const child = (deps.spawn ?? defaultSpawn)(deps.binary ?? 'claude', STATUS_ARGS, {
    cwd: folder,
    env: (deps.environment ?? launchEnv)(deps.env, folder),
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 15_000,
    windowsHide: true,
  });
  let out = '';
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    if (out.length < 65_536) out += chunk;
  });
  // It exits 1 when signed out: the answer is what it printed.
  await run(child, deps.binary ?? 'claude');
  const loggedIn = loggedInOf(out);
  return loggedIn === null ? 'unknown' : loggedIn ? 'signed-in' : 'not-signed-in';
}

/** `status`: installed? then signed in? Exit 0 signed in (or an API key), 4 not signed in, 1 no Claude Code. */
export async function claudeStatus(
  target: { readonly folder: string; readonly label: string; readonly apiKey: boolean },
  deps: SignInDeps,
): Promise<ExitCode> {
  const binary = deps.binary ?? 'claude';
  const version = await claudeVersion(deps);
  if (version === null) throw new CliError(EXIT.failed, sayClaude('errors.notInstalled', { binary }));
  deps.stdout.write(`${sayClaude('status.installed', { version })}\n`);
  if (target.apiKey) {
    deps.stdout.write(`${sayClaude('status.apiKey', { account: target.label })}\n`);
    return EXIT.ok;
  }
  await ensureFolder(target.folder);
  const state = await signedInState(target.folder, deps);
  const key = {
    'signed-in': 'status.signedIn',
    'not-signed-in': 'status.notSignedIn',
    unknown: 'status.unknown',
  } as const;
  deps.stdout.write(`${sayClaude(key[state], { account: target.label })}\n`);
  return state === 'signed-in' ? EXIT.ok : state === 'not-signed-in' ? EXIT.auth : EXIT.failed;
}

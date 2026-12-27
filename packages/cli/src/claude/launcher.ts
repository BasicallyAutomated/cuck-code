/**
 * `<command> claude` (A4h.5; design § AI accounts › Claude Code accounts): starts the UNMODIFIED Claude Code in this
 * folder as the Claude account the folder's project is assigned (A4e.5), and only that account.
 *
 *  - The account's own config folder, `<config dir>/claude-accounts/<account id>` (owner-only), is Claude Code's
 *    `CLAUDE_CONFIG_DIR`: the first launch signs in there through Claude Code's own flow, every later launch is
 *    already signed in. The CLI never opens, reads or copies anything in that folder (docs/w0/A0.7).
 *  - The variables that would sign Claude Code in some other way (an API key, a long-lived token, another config
 *    folder, another vendor) are removed from its environment, so it cannot run as anything but that account.
 *  - No account, no launch: the server answers the project's own account, else the person's app default when they set
 *    one (A4e.5), else none. With none it never falls back to another account, to an API key or to Claude Code's
 *    default sign-in. The answer only ever names the person's own Claude account.
 *  - An API-key account (the person's own Anthropic key, 2026-11-17): the server hands the key over for this
 *    launch; it lives in memory, then in that one Claude Code's `ANTHROPIC_API_KEY`, never in this process's own
 *    environment, a file or a line printed. Claude Code still runs in the account's own folder.
 */
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { chmod, lstat, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { CliError, EXIT, type ExitCode } from '../exit.ts';
import { sayClaude } from './copy.ts';

type Env = Readonly<Record<string, string | undefined>>;
export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

/** Variables that would sign Claude Code in with something other than the project's account. */
export const OTHER_SIGN_INS: readonly string[] = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CONFIG_DIR',
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'AWS_BEARER_TOKEN_BEDROCK',
];

export interface ClaudeAccount {
  readonly id: string;
  readonly label: string;
  /** As the contract types an account's kind; the server names only Claude accounts here (never a ChatGPT plan). */
  readonly kind: 'claude-subscription' | 'api-key' | 'chatgpt-subscription';
  /** The person's app default standing in for a project with no account of its own (the server says so). */
  readonly viaDefault?: boolean;
}

export interface LaunchRequest {
  readonly projectId: string;
  /** The folder Claude Code works in. */
  readonly cwd: string;
  /** What follows `--`, passed to Claude Code unchanged (with `--resume <id>` first when resuming). */
  readonly args: readonly string[];
  /**
   * The account's config folder on this machine as the app names it (its own engine runs use it: one sign-in, and
   * their sessions and the terminal's are the same sessions). Absent: the CLI's own folder for the account.
   */
  readonly folder?: string;
  /** Resuming one of the app's sessions: its id, and the account its Claude Code session lives under. */
  readonly resume?: { readonly sessionId: string; readonly accountId: string };
}

export interface LauncherDeps {
  readonly env: Env;
  /** The CLI's config folder (./paths.ts); the account folders live under it. */
  readonly configDir: string;
  /** The project's Claude account for the signed-in person (the server's answer), or null when none is. */
  readonly assignment: (projectId: string) => Promise<ClaudeAccount | null>;
  /** The person's own key, when the assignment is an API-key account (the server's `openClaudeKey`). */
  readonly openKey: (projectId: string) => Promise<string>;
  readonly binary?: string;
  readonly stdout: { write(text: string): unknown };
  /** Test seams (a mutant swaps one to prove the test fails); the command never sets them. */
  readonly spawn?: SpawnFn;
  readonly folderFor?: (configDir: string, accountId: string) => string;
  readonly environment?: (env: Env, folder: string, key: string | null) => Record<string, string>;
  readonly announce?: (account: ClaudeAccount, key: string | null) => string;
}

/** The line printed before Claude Code starts: the account's name and kind, never its key. */
export function announceLaunch(account: ClaudeAccount, key: string | null): string {
  const start = sayClaude(key === null ? 'starting' : 'startingOnKey', { account: account.label });
  return account.viaDefault === true ? `${start}\n${sayClaude('viaDefault', { account: account.label })}` : start;
}

export const defaultSpawn: SpawnFn = (command, args, options) => nodeSpawn(command, [...args], options);

/** One account's folder: one per account id, never shared. */
export function accountFolder(configDir: string, accountId: string): string {
  if (!/^[\w-]{1,80}$/.test(accountId)) throw new Error('an account folder is named by its id');
  return path.join(configDir, 'claude-accounts', accountId);
}

/**
 * Claude Code's environment: the person's own, minus every other way to sign in, plus the account's folder and, for
 * an API-key account, its key. A new object: the caller's environment (and this process's) is never written.
 */
export function launchEnv(env: Env, folder: string, key: string | null = null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !OTHER_SIGN_INS.includes(name)) out[name] = value;
  }
  out['CLAUDE_CONFIG_DIR'] = folder;
  if (key !== null) out['ANTHROPIC_API_KEY'] = key;
  return out;
}

export async function ensureFolder(folder: string): Promise<void> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const info = await lstat(folder);
  // A link could point the launch at another account's sign-in.
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`${folder} is not a plain folder`);
  await chmod(folder, 0o700);
}

/** Starts Claude Code as the project's account and waits for it to exit; refuses when no account is assigned. */
export async function launchClaude(request: LaunchRequest, deps: LauncherDeps): Promise<ExitCode> {
  const account = await deps.assignment(request.projectId);
  if (account === null) throw new CliError(EXIT.auth, sayClaude('errors.unassigned'));
  // A session is resumed only as the account whose folder holds it (never under another account).
  if (request.resume !== undefined && request.resume.accountId !== account.id)
    throw new CliError(EXIT.auth, sayClaude('errors.resumeOtherAccount', { account: account.label }));
  // A test's folder seam wins (its mutant puts every account in one folder); else the app's folder here, else the CLI's.
  const folder =
    deps.folderFor?.(deps.configDir, account.id) ?? request.folder ?? accountFolder(deps.configDir, account.id);
  await ensureFolder(folder);
  const key = account.kind === 'api-key' ? await deps.openKey(request.projectId) : null;
  deps.stdout.write(
    `${
      request.resume === undefined
        ? (deps.announce ?? announceLaunch)(account, key)
        : sayClaude('resuming', { session: request.resume.sessionId, account: account.label })
    }\n`,
  );
  const binary = deps.binary ?? 'claude';
  const spawn = deps.spawn ?? defaultSpawn;
  const env = (deps.environment ?? launchEnv)(deps.env, folder, key);
  return new Promise<ExitCode>((resolve, reject) => {
    const child = spawn(binary, request.args, { cwd: request.cwd, env, stdio: 'inherit' });
    child.once('error', (error: NodeJS.ErrnoException) => {
      reject(
        error.code === 'ENOENT'
          ? new CliError(EXIT.failed, sayClaude('errors.notInstalled', { binary }))
          : new CliError(EXIT.failed, error.message),
      );
    });
    child.once('exit', (code) => {
      resolve(code === 0 ? EXIT.ok : EXIT.failed);
    });
  });
}

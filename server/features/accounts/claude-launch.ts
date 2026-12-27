/**
 * The Claude Code account's two outward answers (A4e.5, A4h.5; design § AI accounts › Claude Code accounts;
 * docs/w0/A0.7):
 *
 *  - `openLaunchKey`: the person's OWN Anthropic key, when that key is the project's Claude account for them (the
 *    project's own assignment, or the app default they set), for `claude` on their own machine. The contract's one
 *    named outward exception (src/api/contract/accounts.ts): no other account, no other person's choice, nothing for a
 *    subscription or a project with neither.
 *  - `claudeSignInState`: whether an account is signed in for Claude Code on this server's machine. The unmodified
 *    `claude` binary answers itself (`claude auth status --json`) under the account's own config folder; this keeps
 *    ONLY its `loggedIn` yes or no and never opens anything in that folder. A missing binary (`claude --version`
 *    fails) is said plainly: `not-installed`.
 */
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { brand } from '../../../brand/brand.config.ts';
import { cliNamesOf } from '../../../brand/derive.ts';
import type { ClaudeLaunchKey, ClaudeLaunchPlace, ClaudeSignInState } from '../../../src/api/contract/index.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { probeVersion } from '../engines/claude-code.ts';
import { accountFolders, ENV_ALLOWLIST } from '../engines/sign-in.ts';
import {
  claudeAssignmentFor,
  ClaudeAccountRefused,
  getAssignment,
  ownClaudeAccount,
  SUBSCRIPTION_HOLDS_NO_SECRET,
  type ProjectVisible,
} from './claude.ts';
import { accountsDb } from './repo.ts';
import { vaultOf, type AccountsEnv, type Actor } from './service.ts';
import { refOfAccount } from './vault.ts';

/**
 * The person's own Anthropic key that is this project's Claude account for them, for `claude` on their own machine.
 * Refused unless that account is an API key: a subscription has no key, and a project with neither its own account nor
 * a default gets nothing.
 */
export async function openLaunchKey(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
  visible: ProjectVisible,
): Promise<ClaudeLaunchKey> {
  if (!(await visible(projectId))) throw notFound('No such project.');
  let assignment: Awaited<ReturnType<typeof claudeAssignmentFor>>;
  try {
    assignment = await claudeAssignmentFor(env, actor, projectId);
  } catch (error) {
    if (error instanceof ClaudeAccountRefused) throw conflict(error.message);
    throw error;
  }
  if (assignment.kind !== 'api-key') throw conflict(SUBSCRIPTION_HOLDS_NO_SECRET);
  const secret = await vaultOf(env, accountsDb(env.db), actor.orgId).get(refOfAccount(assignment.accountId));
  if (secret === null) throw conflict('The account’s key is missing; replace it in My AI accounts.');
  return { projectId, accountId: assignment.accountId, label: assignment.label, key: secret.reveal() };
}

export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

export interface SignInProbe {
  /** The `claude` executable (the engines' `DEFAULT_BINARIES`, or a test's stand-in). */
  readonly binary: string;
  /** The engines root (engines/accounts.ts `enginesRoot`): the account folders live under it. */
  readonly root: string;
  readonly hostEnv?: NodeJS.ProcessEnv;
  readonly spawn?: SpawnFn;
}

const COMMAND = cliNamesOf(brand.app).command;
const quote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

/** What the person runs on the server's machine: Claude Code's own sign-in under the account's folder (the CLI). */
export const signInCommandFor = (configDir: string): string => `${COMMAND} claude sign-in --folder ${quote(configDir)}`;

/** `claude auth status --json`, reduced to its `loggedIn` at once: nothing else of its answer is kept. */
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

/** Runs `<binary> auth status --json` under the folders, with no credential of the host's in its environment. */
function authStatus(probe: SignInProbe, folders: { config: string; home: string }): Promise<boolean | null> {
  const host = probe.hostEnv ?? process.env;
  const env: Record<string, string> = {};
  for (const name of ENV_ALLOWLIST) {
    const value = host[name];
    if (value !== undefined) env[name] = value;
  }
  env['CLAUDE_CONFIG_DIR'] = folders.config;
  env['HOME'] = folders.home;
  env['USERPROFILE'] = folders.home;
  return new Promise((resolve) => {
    let out = '';
    let child: ChildProcess;
    try {
      child = (probe.spawn ?? ((c, a, o) => nodeSpawn(c, [...a], o)))(probe.binary, ['auth', 'status', '--json'], {
        cwd: folders.home,
        env,
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 15_000,
        windowsHide: true,
      });
    } catch {
      resolve(null);
      return;
    }
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (out.length < 65_536) out += chunk;
    });
    child.on('error', () => {
      resolve(null);
    });
    // `auth status` exits 1 when signed out: the answer is in what it printed, not its code.
    child.on('close', () => {
      resolve(loggedInOf(out));
    });
  });
}

/** Whether one of the actor's own Claude accounts is signed in for Claude Code on this machine. */
export async function claudeSignInState(
  env: AccountsEnv,
  actor: Actor,
  accountId: string,
  probe: SignInProbe,
): Promise<ClaudeSignInState> {
  const row = await ownClaudeAccount(env, actor, accountId);
  if (row.kind === 'api-key')
    return { accountId: row.id, state: 'api-key', claudeCodeVersion: null, signInCommand: null, configFolder: null };
  const folders = accountFolders(probe.root, actor.orgId, row.id);
  const signInCommand = signInCommandFor(folders.config);
  const configFolder = folders.config;
  const version = await probeVersion(
    {
      binary: probe.binary,
      ...(probe.hostEnv === undefined ? {} : { hostEnv: probe.hostEnv }),
      ...(probe.spawn === undefined ? {} : { spawn: probe.spawn }),
    },
    tmpdir(),
    AbortSignal.timeout(20_000),
  );
  if (version === null)
    return { accountId: row.id, state: 'not-installed', claudeCodeVersion: null, signInCommand, configFolder };
  // A folder that was never made was never signed in: nothing is created, nothing is run.
  if (!existsSync(folders.config) || !existsSync(folders.home))
    return {
      accountId: row.id,
      state: 'not-signed-in',
      claudeCodeVersion: version.version,
      signInCommand,
      configFolder,
    };
  const loggedIn = await authStatus(probe, folders);
  return {
    accountId: row.id,
    state: loggedIn === null ? 'unknown' : loggedIn ? 'signed-in' : 'not-signed-in',
    claudeCodeVersion: version.version,
    signInCommand,
    configFolder,
  };
}

/**
 * Where `<command> claude` starts Claude Code on this machine (2026-11-20: the app and the CLI share "the same
 * memories" and each other's transcripts): the project's Claude account, its own config folder here (the one this
 * app's engine runs use: one sign-in, one place for its sessions, read into the app by ../sessions/claude-transcripts.ts)
 * and the project's folder. No account: no folders.
 */
export async function claudeLaunchPlace(
  env: AccountsEnv,
  actor: Actor,
  projectId: string,
  visible: ProjectVisible,
  root: string,
  projectFolder: () => Promise<string>,
): Promise<ClaudeLaunchPlace> {
  const assignment = await getAssignment(env, actor, projectId, visible);
  if (assignment.account === null) return { projectId, account: null, configFolder: null, projectFolder: null };
  return {
    projectId,
    account: assignment.account,
    configFolder: accountFolders(root, actor.orgId, assignment.account.id).config,
    projectFolder: await projectFolder(),
  };
}

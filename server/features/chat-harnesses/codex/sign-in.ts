/**
 * Signing a ChatGPT plan in for Codex (the Codex harness's `terminal` sign-in method; src/api/contract/chat-harnesses.ts
 * `ChatHarnessSignInMethod`): a terminal on THIS machine that runs exactly Codex's own `codex login --device-auth` (or
 * `codex logout`) under the account's own CODEX_HOME, and nothing else: no shell, so the person can do nothing in it but
 * OpenAI's own sign-in. Device code, not Codex's browser flow: that one waits for OpenAI to redirect to a server on
 * this machine's localhost, which a person's browser elsewhere never reaches. (A ChatGPT workspace may need device-code
 * sign-in switched on in its security settings first; Codex says so on the screen when it is off.)
 *
 * The PROXY, as Claude Code's (../../accounts/claude-terminal.ts): while it runs, what Codex prints is read as plain
 * text (./sign-in-screen.ts), so the card shows OpenAI's link and the one-time code to enter there (`deviceCode`).
 * Nothing is typed back: Codex signs in by itself once the code is entered. This server takes no part in the sign-in
 * and never opens what Codex writes in CODEX_HOME: whether it is signed in is Codex's own `codex login status`.
 *
 * The environment is BUILT (the engines' allowlist plus the account's folders), so no key or token of the host's, and
 * not the host's own CODEX_HOME, reaches it.
 */
import { spawn } from 'node:child_process';
import type { CodeTerminal } from '../../../../src/api/contract/index.ts';
import { conflict, HttpError, notFound, validation } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';
import { isCodexAccount } from '../../accounts/codex.ts';
import { accountsDb, statusOf, type AccountRow } from '../../accounts/repo.ts';
import { launchOf, removeTtyFile, startCommandTerminal, ttyFileFor } from '../../code/command-terminal.ts';
import { liveOf } from '../../code/module.ts';
import { enginesRoot } from '../../engines/accounts.ts';
import { codexInstall } from '../../engines/codex-install.ts';
import { ENV_ALLOWLIST, ensureAccountFolders } from '../../engines/sign-in.ts';
import { CodexSignInScreen } from './sign-in-screen.ts';
import type { ChatHarnessSignInProgress, ChatHarnessSignInState } from '../../../../src/api/contract/index.ts';
import type { HarnessAsker, HarnessSignInProvider } from '../registry.ts';

/** Codex's own sign-in and sign-out (device code: see the header). */
export const CODEX_SIGN_IN_ARGS: Readonly<Record<'sign-in' | 'sign-out', readonly string[]>> = {
  'sign-in': ['login', '--device-auth'],
  'sign-out': ['logout'],
};

/** The terminal's key in the code module's live work. */
export const codexSignInTerminalKey = (accountId: string): string => `codex-sign-in.${accountId}`;

/** The width Codex draws its sign-in at (its link fits on one line). */
const SIGN_IN_COLS = 120;
/** How long an ended sign-in's answer stays readable, then it is let go of. */
const ENDED_GRACE_MS = 2 * 60_000;
const STATUS_MS = 15_000;

/** One of the person's own accounts Codex runs as, or a 404 (never someone else's, never a revoked one). */
async function ownCodexAccount(asker: HarnessAsker, accountId: string): Promise<AccountRow> {
  const row = await accountsDb(asker.env.db)
    .selectFrom('ai_accounts')
    .selectAll()
    .where('id', '=', accountId)
    .executeTakeFirst();
  if (
    row?.scope !== 'person' ||
    row.owner_user_id !== asker.actor.userId ||
    !isCodexAccount(row) ||
    statusOf(row, asker.env.now()).kind === 'revoked'
  )
    throw notFound('That Codex account');
  return row;
}

/** The sign-in's environment: the engines' allowlist, a terminal, and the account's own CODEX_HOME and home. */
function signInEnv(folders: { readonly config: string; readonly home: string }): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of ENV_ALLOWLIST) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  env['TERM'] = 'xterm-256color';
  env['CODEX_HOME'] = folders.config;
  env['HOME'] = folders.home;
  env['USERPROFILE'] = folders.home;
  return env;
}

/** Codex's own answer to `codex login status` in the account's CODEX_HOME: its exit code and words, nothing else. */
function loginStatus(
  binary: string,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<'signed-in' | 'not-signed-in' | 'unknown'> {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(binary, ['login', 'status'], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: STATUS_MS,
      windowsHide: true,
    });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => (out += chunk));
    child.stderr.on('data', (chunk: string) => (out += chunk));
    child.on('error', () => {
      resolve('unknown');
    });
    child.on('exit', (code) => {
      if (/not logged in/i.test(out)) resolve('not-signed-in');
      else if (code === 0 && /logged in/i.test(out)) resolve('signed-in');
      else resolve('unknown');
    });
  });
}

interface Held {
  readonly terminalId: string;
  readonly accountId: string;
  readonly userId: string;
  readonly action: 'sign-in' | 'sign-out';
  readonly screen: CodexSignInScreen;
}

const held = new WeakMap<AppServices, Map<string, Held>>();
function heldOf(services: AppServices): Map<string, Held> {
  let map = held.get(services);
  if (map === undefined) {
    map = new Map();
    held.set(services, map);
  }
  return map;
}

function heldSignIn(asker: HarnessAsker, accountId: string, terminalId: string): Held {
  const entry = held.get(asker.services)?.get(terminalId);
  // Another person's sign-in, or one of another account, is not found (as the terminal itself is).
  if (entry?.userId !== asker.actor.userId || entry.accountId !== accountId) throw notFound('The terminal');
  return entry;
}

/** What the sign-in terminal shows: its stage, OpenAI's link, the one-time code, the last lines. */
export function progressOf(entry: Held): ChatHarnessSignInProgress {
  const screen = entry.screen;
  return {
    terminalId: entry.terminalId,
    accountId: entry.accountId,
    action: entry.action,
    stage: screen.stage,
    url: screen.url,
    promptSeen: false,
    lines: screen.lines(),
    exited: screen.exited,
    exitCode: screen.exitCode,
    deviceCode: entry.action === 'sign-in' ? screen.deviceCode : null,
  };
}

export const CODEX_SIGN_IN_TERMINAL: HarnessSignInProvider = {
  async state(asker, accountId): Promise<ChatHarnessSignInState> {
    const row = await ownCodexAccount(asker, accountId);
    const install = await codexInstall(asker.services);
    const binary = asker.services.config.CODEX_BINARY;
    if (row.kind === 'api-key')
      return {
        harness: 'codex',
        accountId,
        state: 'api-key',
        version: install.version,
        signInCommand: null,
        configFolder: null,
      };
    const folders = await ensureAccountFolders(enginesRoot(asker.services), asker.actor.orgId, row.id);
    const command = `CODEX_HOME='${folders.config}' ${binary} ${CODEX_SIGN_IN_ARGS['sign-in'].join(' ')}`;
    if (!install.installed)
      return {
        harness: 'codex',
        accountId,
        state: 'not-installed',
        version: null,
        signInCommand: command,
        configFolder: folders.config,
      };
    const state = await loginStatus(binary, signInEnv(folders), folders.home);
    return {
      harness: 'codex',
      accountId,
      state,
      version: install.version,
      signInCommand: command,
      configFolder: folders.config,
    };
  },

  async open(asker, accountId, body): Promise<CodeTerminal> {
    const row = await ownCodexAccount(asker, accountId);
    if (row.kind !== 'chatgpt-subscription')
      throw validation('An OpenAI key account has nothing to sign in: Codex runs on the key itself.');
    const install = await codexInstall(asker.services);
    if (!install.installed)
      throw new HttpError('unavailable', 'Codex isn’t installed on this machine: install it, then try again.');
    const folders = await ensureAccountFolders(enginesRoot(asker.services), asker.actor.orgId, row.id);
    const env = signInEnv(folders);
    const ttyFile = ttyFileFor('codex-sign-in-');
    const size = { cols: SIGN_IN_COLS, rows: body.rows };
    const launch = launchOf(
      asker.services.config.CODEX_BINARY,
      CODEX_SIGN_IN_ARGS[body.action],
      size,
      process.env,
      ttyFile,
    );
    if (!launch.resizable) removeTtyFile(ttyFile);
    const screen = new CodexSignInScreen(body.action);
    const map = heldOf(asker.services);
    const view = await liveOf(asker.services).openTerminal(
      codexSignInTerminalKey(row.id),
      asker.actor.userId,
      size,
      (sink) =>
        Promise.resolve(
          startCommandTerminal(
            'codex',
            launch,
            folders.home,
            env,
            sink,
            {
              output: (text) => {
                screen.write(text);
              },
              exit: (code) => {
                screen.exit(code);
              },
            },
            launch.resizable ? ttyFile : null,
          ),
        ),
    );
    map.set(view.id, {
      terminalId: view.id,
      accountId: row.id,
      userId: asker.actor.userId,
      action: body.action,
      screen,
    });
    // Let go of it a while after the program ends (the card reads its last stage first).
    const sweep = setInterval(() => {
      if (!screen.exited) return;
      clearInterval(sweep);
      setTimeout(() => map.delete(view.id), ENDED_GRACE_MS).unref();
    }, 1_000);
    sweep.unref();
    return view;
  },

  // A refusal (another person's terminal, a code sent) is a rejected promise, never a throw.
  progress(asker, accountId, terminalId): Promise<ChatHarnessSignInProgress> {
    return Promise.resolve().then(() => progressOf(heldSignIn(asker, accountId, terminalId)));
  },

  sendCode(asker, accountId, terminalId): Promise<ChatHarnessSignInProgress> {
    return Promise.resolve().then(() => {
      heldSignIn(asker, accountId, terminalId);
      // Device code: the person enters Codex's code on OpenAI's page; there is nothing to type here.
      throw conflict('Codex takes no code here: enter the code it shows on OpenAI’s page.');
    });
  },

  async close(asker, accountId, terminalId): Promise<CodeTerminal> {
    const view = await liveOf(asker.services).closeTerminal(
      codexSignInTerminalKey(accountId),
      asker.actor.userId,
      terminalId,
    );
    const entry = held.get(asker.services)?.get(terminalId);
    if (entry?.userId === asker.actor.userId && entry.accountId === accountId)
      held.get(asker.services)?.delete(terminalId);
    return view;
  },
};

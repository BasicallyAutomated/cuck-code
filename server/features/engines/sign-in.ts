/**
 * How an outside engine is signed in for ONE run (A4e.5; design § AI accounts › Claude Code accounts; docs/w0/A0.7):
 *
 *  - A Claude subscription is pass-through only. The unmodified `claude` binary runs under that account's own config
 *    folder (`CLAUDE_CONFIG_DIR`) and its own home, and signs in there through Anthropic's own flow. This server never
 *    opens, copies or relays anything in that folder: it only names it.
 *  - An API-key account is opened from the vault for the run and handed to the engine in its environment, nowhere
 *    else (never an argument, which `ps` shows, and never a log line).
 *
 *  - A ChatGPT plan (the Codex harness, `chatgpt-subscription`) is pass-through the same way: the unmodified `codex`
 *    binary runs with that account's own `CODEX_HOME` (and home), where Codex's own `codex login` signed it in.
 *  - Codex on an OpenAI key still gets the account's own `CODEX_HOME`, so it never reads the host's `~/.codex` sign-in,
 *    and its sessions resume in that account's folder only; the key itself is in its environment.
 *
 * The engine's environment is BUILT, never inherited: a short allowlist of the host's variables (PATH, locale, temp)
 * plus the run's own sign-in. So the server's database URL, its sealing key, and any vendor key or Claude token that
 * happens to be set on the host never reach the engine, and an engine can never fall back to another credential.
 */
import { chmod, lstat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExternalEngineKind } from '@cuckcode/agent-runtime';
import type { Secret } from '../../core/secrets/index.ts';

export type EngineSignIn =
  | {
      /** A Claude subscription: the account's own folder; the binary signs in there by itself. */
      readonly kind: 'claude-config';
      readonly accountId: string;
      readonly configDir: string;
      readonly homeDir: string;
    }
  | {
      /** A ChatGPT plan (Codex): the account's own `CODEX_HOME`; the binary signed in there by itself. */
      readonly kind: 'codex-home';
      readonly accountId: string;
      readonly codexHome: string;
      readonly homeDir: string;
    }
  | {
      readonly kind: 'api-key';
      readonly accountId: string;
      readonly vendor: EngineKeyVendor;
      readonly secret: Secret;
      /**
       * The account's API base when it is not the vendor's default (a proxy, the person's own model server: a local
       * Qwen behind an OpenAI-compatible endpoint). OpenCode and Codex are told it as their provider's base URL. Absent: the
       * default.
       */
      readonly baseUrl?: string | null;
      /**
       * Claude Code on an Anthropic key (A4e.5): the account's own config folder and home, so the binary reads no
       * host sign-in or settings and its sessions resume in that account's folder only. Absent for OpenCode.
       */
      readonly claudeFolders?: { readonly config: string; readonly home: string };
      /** Codex on an OpenAI key: the account's own `CODEX_HOME` and home (its sessions live there). Absent otherwise. */
      readonly codexFolders?: { readonly codexHome: string; readonly home: string };
    };

/** The key vendors an engine can be signed in with (`local` and `ollama`: a server of the person's own, OpenAI-shaped). */
export type EngineKeyVendor = 'anthropic' | 'openai-compatible' | 'fireworks' | 'local' | 'ollama';

/** Vendors whose server may take no key at all (the person's own): an account with none still signs the engine in. */
export const KEYLESS_VENDORS: ReadonlySet<EngineKeyVendor> = new Set(['local', 'ollama']);

/** Why an engine was not started: always a refusal, never a fallback to some other account. */
export type EngineRefusal =
  | 'no-account' // the project has no account for this engine (never falls back)
  | 'wrong-kind' // e.g. a subscription offered to OpenCode (A0.7: only the unmodified `claude` binary may use one)
  | 'not-installed'
  | 'not-signed-in';

export class EngineRefused extends Error {
  readonly reason: EngineRefusal;

  constructor(reason: EngineRefusal) {
    super(`engine refused: ${reason}`);
    this.name = 'EngineRefused';
    this.reason = reason;
  }
}

/** Resolves an account id to the run's sign-in. The server's resolver checks the account is the project's own. */
export interface EngineSignInPort {
  signIn(accountId: string, engine: ExternalEngineKind): Promise<EngineSignIn>;
}

/** The host variables an engine may see. Everything else (keys, tokens, the server's own config) is left behind. */
export const ENV_ALLOWLIST: readonly string[] = [
  'PATH',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'TERM',
  'TMPDIR',
  'TEMP',
  'TMP',
  'SystemRoot',
  'ComSpec',
  'PATHEXT',
];

/** Variables that would sign an engine in with something other than its run's account. Never passed through. */
export const CREDENTIAL_VARIABLES: readonly string[] = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CONFIG_DIR',
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'OPENAI_API_KEY',
  'FIREWORKS_API_KEY',
  'CODEX_HOME',
  'CODEX_API_KEY',
  'CODEX_ACCESS_TOKEN',
  'OPENAI_BASE_URL',
];

const KEY_VARIABLE: Readonly<Record<EngineKeyVendor, string>> = {
  anthropic: 'ANTHROPIC_API_KEY',
  'openai-compatible': 'OPENAI_API_KEY',
  fireworks: 'FIREWORKS_API_KEY',
  local: 'OPENAI_API_KEY',
  ollama: 'OPENAI_API_KEY',
};

/**
 * The environment of one engine run: the allowlisted host variables, then the sign-in, then `extra` (the engine's own
 * settings, which may not name a credential variable). `reveal()` is called here, at the one place the key goes to
 * the process that sends it to its own vendor.
 */
export function engineEnv(
  host: NodeJS.ProcessEnv,
  signIn: EngineSignIn,
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of ENV_ALLOWLIST) {
    const value = host[name];
    if (value !== undefined) env[name] = value;
  }
  for (const name of Object.keys(extra)) {
    if (CREDENTIAL_VARIABLES.includes(name)) throw new Error(`engine settings may not set ${name}`);
  }
  Object.assign(env, extra);
  if (signIn.kind === 'claude-config') {
    env['CLAUDE_CONFIG_DIR'] = signIn.configDir;
    env['HOME'] = signIn.homeDir;
    env['USERPROFILE'] = signIn.homeDir;
  } else if (signIn.kind === 'codex-home') {
    env['CODEX_HOME'] = signIn.codexHome;
    env['HOME'] = signIn.homeDir;
    env['USERPROFILE'] = signIn.homeDir;
  } else {
    if (signIn.codexFolders !== undefined) {
      env['CODEX_HOME'] = signIn.codexFolders.codexHome;
      env['HOME'] = signIn.codexFolders.home;
      env['USERPROFILE'] = signIn.codexFolders.home;
    }
    if (signIn.claudeFolders !== undefined) {
      env['CLAUDE_CONFIG_DIR'] = signIn.claudeFolders.config;
      env['HOME'] = signIn.claudeFolders.home;
      env['USERPROFILE'] = signIn.claudeFolders.home;
    }
    env[KEY_VARIABLE[signIn.vendor]] = signIn.secret.reveal();
  }
  return env;
}

/** Where an account's folders live under the engines root: one per organisation and account, never shared. */
export function accountFolders(root: string, orgId: string, accountId: string): { config: string; home: string } {
  if (!/^[0-9a-f-]{36}$/i.test(orgId) || !/^[0-9a-f-]{36}$/i.test(accountId)) {
    throw new Error('account folders are named by ids');
  }
  const base = join(root, orgId, accountId);
  return { config: join(base, 'config'), home: join(base, 'home') };
}

/**
 * Creates an account's folders (owner-only, 0700) and refuses one that is a link: a link could point the run at
 * another account's sign-in. Returns the two folders.
 */
export async function ensureAccountFolders(
  root: string,
  orgId: string,
  accountId: string,
): Promise<{ config: string; home: string }> {
  const folders = accountFolders(root, orgId, accountId);
  for (const dir of [join(root, orgId), join(root, orgId, accountId), folders.config, folders.home]) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const info = await lstat(dir);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('an account folder is not a plain folder');
    await chmod(dir, 0o700);
  }
  return folders;
}

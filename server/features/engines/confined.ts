/**
 * An outside engine run INSIDE this machine's local sandbox (L.23: a paired peer's engine at this machine's Sandbox
 * ceiling), through the streaming exec of ../sandboxes/local-stream.ts. The adapters (./claude-code.ts, ./opencode.ts)
 * stay the same programs speaking the same streams; only how their child starts changes (`EngineConfinement`):
 *
 *  - the engine's binary is reachable inside: its install (the folder its PATH entry sits in, or that folder's parent
 *    when it is a `bin`, and the folder its real file sits in) is bound back read-only;
 *  - the account's sign-in is carried in READ-ONLY: its credentials file is bound, read-only, into a config folder of
 *    the engine's own (`state`: per peer, engine and account, kept between turns so a session resumes there); the
 *    account's own folder is never written and nothing else under the sign-ins root is visible;
 *  - the permission bridge (an HTTP MCP server on this machine's loopback) is reachable at its own address inside;
 *  - egress only to the engine's provider (`providerEgress`): everything else is blocked, the machine's own loopback
 *    ports included;
 *  - writable: the project folder, the engine's state and the run's own scratch; the person's home, this app's data,
 *    every sign-in and the other projects are hidden.
 *
 * Not on Windows or macOS (no local sandbox there), nor with LOCAL_SANDBOX=off: the caller refuses by name.
 */
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { constants, existsSync } from 'node:fs';
import { access, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { ExternalEngineKind } from '@cuckcode/agent-runtime';
import { openStreamSandbox, type HostPort } from '../sandboxes/local-stream.ts';
import type { EngineSignIn } from './sign-in.ts';
import { keepClaudeTranscripts } from './claude-retention.ts';

/** What one confined start needs beyond the adapter's own spawn arguments. */
export interface ConfinedLaunch {
  readonly signIn: EngineSignIn | null;
  /** The run's own files the engine reads (its MCP config). */
  readonly readable: readonly string[];
  /** The run's own scratch it writes (OpenCode's config, data and state folders). */
  readonly writable: readonly string[];
  /** Ports on this machine's 127.0.0.1 the engine may reach (the permission bridge). */
  readonly loopback: readonly number[];
  /** Ports the engine listens on inside, reached from here. */
  readonly expose: readonly number[];
}

export interface ConfinedChild {
  readonly child: ChildProcess;
  readonly exposed: ReadonlyMap<number, number>;
}

/** How an adapter starts its child inside the sandbox. */
export interface EngineConfinement {
  spawn(
    command: string,
    args: readonly string[],
    options: { readonly cwd: string; readonly env: Readonly<Record<string, string>> } & Pick<
      SpawnOptions,
      'stdio' | 'signal' | 'timeout'
    >,
    launch: ConfinedLaunch,
  ): Promise<ConfinedChild>;
}

const ANTHROPIC: readonly HostPort[] = [
  { host: 'api.anthropic.com', port: 443 },
  // A subscription's sign-in refreshes its token here.
  { host: 'console.anthropic.com', port: 443 },
  { host: 'platform.claude.com', port: 443 },
];
/** A ChatGPT plan's run (Codex): ChatGPT's backend, and OpenAI's sign-in, where it refreshes its token. */
const CHATGPT: readonly HostPort[] = [
  { host: 'chatgpt.com', port: 443 },
  { host: 'auth.openai.com', port: 443 },
  { host: 'api.openai.com', port: 443 },
];
const VENDOR_HOSTS: Readonly<Record<Extract<EngineSignIn, { kind: 'api-key' }>['vendor'], readonly HostPort[]>> = {
  anthropic: [{ host: 'api.anthropic.com', port: 443 }],
  fireworks: [{ host: 'api.fireworks.ai', port: 443 }],
  'openai-compatible': [{ host: 'api.openai.com', port: 443 }],
  // The person's own server has no default host: only its base URL's (below).
  local: [],
  ollama: [],
};

/** The host an account's own base URL names (a proxy, the person's model server), or null. */
function baseHost(baseUrl: string | null | undefined): HostPort | null {
  if (baseUrl === null || baseUrl === undefined) return null;
  try {
    const url = new URL(baseUrl);
    const port = url.port === '' ? (url.protocol === 'http:' ? 80 : 443) : Number(url.port);
    return { host: url.hostname, port };
  } catch {
    return null;
  }
}

/** The engine's provider: the only hosts its run may reach. */
export function providerEgress(engine: ExternalEngineKind, signIn: EngineSignIn | null): readonly HostPort[] {
  if (signIn === null) return [];
  if (engine === 'claude-code') return ANTHROPIC;
  if (signIn.kind === 'codex-home') return engine === 'codex' ? CHATGPT : [];
  if (signIn.kind !== 'api-key') return [];
  const own = baseHost(signIn.baseUrl);
  return own === null ? VENDOR_HOSTS[signIn.vendor] : [own];
}

/** Where `command` resolves on `PATH` (or itself, when it names a path), or null. */
export async function resolveBinary(command: string, searchPath: string | undefined): Promise<string | null> {
  const candidates = command.includes(path.sep)
    ? [path.resolve(command)]
    : (searchPath ?? '').split(path.delimiter).flatMap((dir) => (dir === '' ? [] : [path.join(dir, command)]));
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // not here
    }
  }
  return null;
}

/** The folders an engine's install needs readable: its PATH entry's folder (or its prefix), and its real file's. */
export async function installPaths(binary: string): Promise<string[]> {
  const dir = path.dirname(binary);
  const prefix = path.basename(dir) === 'bin' ? path.dirname(dir) : dir;
  const real = await realpath(binary).catch(() => binary);
  return [...new Set([prefix, path.dirname(real)])];
}

export interface LocalConfinementOptions {
  /** The bubblewrap binary (../sessions/local-sandbox.ts `sandboxTool`). */
  readonly tool: string;
  readonly engine: ExternalEngineKind;
  /** The engine's own state, per peer (`<state>/<engine>/<account>/{config,home}`). */
  readonly stateRoot: string;
  /** Folders hidden from the engine (the home, this app's data, the sign-ins root, the projects root). */
  readonly hidden: readonly string[];
  /** More folders it may read (a test's stand-in engine script). */
  readonly readable?: readonly string[];
  /** More hosts it may reach beyond its provider (a test's stand-in provider). */
  readonly egress?: readonly HostPort[];
}

/** The sign-in files carried in read-only: Claude Code's, and Codex's (`auth.json` in its CODEX_HOME). */
const CREDENTIAL_FILES: Readonly<Record<ExternalEngineKind, readonly string[]>> = {
  'claude-code': ['.credentials.json'],
  opencode: [],
  codex: ['auth.json'],
};

/** The account's own folders a run's sign-in names (its config folder, or CODEX_HOME, and its home). */
function foldersOf(signIn: EngineSignIn): { readonly config: string; readonly home: string } | null {
  if (signIn.kind === 'claude-config') return { config: signIn.configDir, home: signIn.homeDir };
  if (signIn.kind === 'codex-home') return { config: signIn.codexHome, home: signIn.homeDir };
  if (signIn.codexFolders !== undefined)
    return { config: signIn.codexFolders.codexHome, home: signIn.codexFolders.home };
  return signIn.claudeFolders ?? null;
}

/** Engines started in this machine's local sandbox (bubblewrap). */
export function localEngineConfinement(options: LocalConfinementOptions): EngineConfinement {
  return {
    async spawn(command, args, spawnOptions, launch) {
      const binary = await resolveBinary(command, spawnOptions.env['PATH']);
      const env: Record<string, string> = { ...spawnOptions.env };
      const writable = [spawnOptions.cwd, ...launch.writable];
      const files: { from: string; to: string }[] = [];
      const signIn = launch.signIn;
      const folders = signIn === null ? null : foldersOf(signIn);
      if (signIn !== null && folders !== null) {
        const state = path.join(options.stateRoot, options.engine, signIn.accountId);
        const config = path.join(state, 'config');
        const home = path.join(state, 'home');
        for (const dir of [config, home]) await mkdir(dir, { recursive: true, mode: 0o700 });
        writable.push(state);
        env[options.engine === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'] = config;
        // Claude Code deletes conversations it thinks are old when it starts: this folder keeps them first.
        if (options.engine === 'claude-code') await keepClaudeTranscripts(config);
        env['HOME'] = home;
        env['USERPROFILE'] = home;
        for (const name of CREDENTIAL_FILES[options.engine]) {
          const from = path.join(folders.config, name);
          if (existsSync(from)) files.push({ from, to: path.join(config, name) });
        }
      }
      const sandbox = await openStreamSandbox({
        tool: options.tool,
        command,
        args,
        cwd: spawnOptions.cwd,
        env,
        writable,
        readable: [
          ...(binary === null ? [] : await installPaths(binary)),
          ...(options.readable ?? []),
          ...launch.readable,
        ],
        hidden: options.hidden.filter((dir) => existsSync(dir)),
        files,
        loopback: launch.loopback,
        egress: [...providerEgress(options.engine, signIn), ...(options.egress ?? [])],
        expose: launch.expose,
        stdio: spawnOptions.stdio,
        ...(spawnOptions.signal === undefined ? {} : { signal: spawnOptions.signal }),
        ...(spawnOptions.timeout === undefined ? {} : { timeout: spawnOptions.timeout }),
      });
      return { child: sandbox.child, exposed: sandbox.exposed };
    },
  };
}

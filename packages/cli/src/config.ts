/**
 * Settings: `<command> config get|set|unset|list`, read at every start. Three places, most specific first:
 *
 *  - `local`: this project, in the USER's settings file (`projects["/abs/root"]`): never in the repository, so a
 *    cloned repository cannot grant itself anything — the security-sensitive keys (`allowCommands`,
 *    `envPassthrough`, `runGitHooks`) live here or globally, never in the project file;
 *  - `project`: `<root>/.<command>/config.json`, shared with the team in the repository: only keys that cannot widen
 *    what the agent may do (the test command, more deny patterns, more protected paths);
 *  - `global`: the user's settings file, top level.
 *
 * Flags and environment variables (`<PREFIX>_SERVER`, `<PREFIX>_MODEL`) beat all three. Lists add up across the
 * places (a project's deny patterns add to the user's); everything else takes the most specific value.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isPermissionMode } from '../../tool-host/src/protocol/permissions.ts';
import { legacyDataFolders } from '../../../server/features/project-folders/legacy-folders.ts';
import { envName, PROJECT_DIR } from './brand.ts';
import { say } from './copy.ts';
import { CliError, EXIT } from './exit.ts';
import type { CliPaths } from './paths.ts';

export type Scope = 'global' | 'project' | 'local';
type Kind = 'url' | 'mode' | 'theme' | 'style' | 'boolean' | 'list' | 'text';

interface Spec {
  readonly kind: Kind;
  /** Where it may be set; the first is where `config set` writes by default. */
  readonly scopes: readonly Scope[];
}

export const SETTINGS = {
  server: { kind: 'url', scopes: ['global', 'local'] },
  model: { kind: 'text', scopes: ['global', 'local'] },
  permissionMode: { kind: 'mode', scopes: ['global', 'local'] },
  theme: { kind: 'theme', scopes: ['global'] },
  namingStyle: { kind: 'style', scopes: ['global'] },
  /** The output style (./features/standing.ts); a command is never settable from the project file. */
  outputStyle: { kind: 'text', scopes: ['global', 'local'] },
  /** A command that prints the status line (./features/statusline.ts): runs code, so never from the repository. */
  statusLine: { kind: 'text', scopes: ['global', 'local'] },
  testCommand: { kind: 'text', scopes: ['project', 'local'] },
  junitPath: { kind: 'text', scopes: ['project', 'local'] },
  allowCommands: { kind: 'list', scopes: ['local', 'global'] },
  denyCommands: { kind: 'list', scopes: ['global', 'project', 'local'] },
  protectedPaths: { kind: 'list', scopes: ['project', 'global', 'local'] },
  runGitHooks: { kind: 'boolean', scopes: ['local', 'global'] },
  auditLog: { kind: 'boolean', scopes: ['global'] },
  envPassthrough: { kind: 'list', scopes: ['local', 'global'] },
} as const satisfies Readonly<Record<string, Spec>>;

export type SettingKey = keyof typeof SETTINGS;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export interface Settings {
  readonly server: string | null;
  readonly model: string | null;
  readonly permissionMode: 'ask' | 'acceptEdits' | 'plan';
  readonly theme: 'auto' | 'dark' | 'light';
  /** The naming style of the commands and words (A1.14): null follows the default (cuck). */
  readonly namingStyle: 'cuck' | 'standard' | null;
  readonly outputStyle: string | null;
  readonly statusLine: string | null;
  readonly testCommand: string | null;
  readonly junitPath: string | null;
  readonly allowCommands: readonly string[];
  readonly denyCommands: readonly string[];
  readonly protectedPaths: readonly string[];
  /** Commits by the agent run the repository's hooks (default false: hooks run arbitrary code). */
  readonly runGitHooks: boolean;
  readonly auditLog: boolean;
  readonly envPassthrough: readonly string[];
}

/**
 * The defaults (L.15: the release is local only, 2026-11-17): with nothing set, `server` is `local`, so a plain
 * `cuck` boots or attaches to the app folder's one engine (./engine, ./connect.ts). A URL in the settings or
 * `--server <url>` still reaches another engine (a `cuck serve` box, the tests' servers); `--mock` the mock agent.
 */
export const DEFAULT_SETTINGS: Settings = {
  server: 'local', // LOCAL_SERVER (./local); a literal, so the settings never load the local runtime
  model: null,
  permissionMode: 'ask',
  theme: 'auto',
  namingStyle: null,
  outputStyle: null,
  statusLine: null,
  testCommand: null,
  junitPath: null,
  allowCommands: [],
  denyCommands: [],
  protectedPaths: [],
  runGitHooks: false,
  auditLog: true,
  envPassthrough: [],
};

type Values = Partial<Record<SettingKey, unknown>>;

export interface LoadedConfig {
  readonly settings: Settings;
  /** Where each key's value came from (`default` when nowhere). */
  readonly sources: Readonly<Record<SettingKey, Scope | 'env' | 'default'>>;
  readonly files: { readonly user: string; readonly project: string };
}

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}

function usage(message: string): CliError {
  return new CliError(EXIT.usage, message);
}

/** A typed value from the command line (`config set`) or a file; throws with the reason. */
export function parseSetting(key: SettingKey, raw: unknown): Settings[SettingKey] {
  const spec: Spec = SETTINGS[key];
  const bad = (reason: keyof typeof REASONS): never => {
    throw usage(say('config.badValue', { key, reason: say(REASONS[reason]) }));
  };
  switch (spec.kind) {
    case 'url': {
      if (typeof raw !== 'string') return bad('url');
      // `local`: no hub, the engine in this process (./local).
      if (raw === 'local') return raw;
      try {
        const url = new URL(raw);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return bad('url');
        return url.href.replace(/\/$/, '');
      } catch {
        return bad('url');
      }
    }
    case 'mode':
      // bypass is never a setting: it takes the flag (and its warning) every time.
      return isPermissionMode(raw) && raw !== 'bypass' && raw !== 'auto' ? raw : bad('mode');
    case 'theme':
      return raw === 'auto' || raw === 'dark' || raw === 'light' ? raw : bad('theme');
    case 'style':
      return raw === 'cuck' || raw === 'standard' ? raw : bad('style');
    case 'boolean':
      if (typeof raw === 'boolean') return raw;
      return raw === 'true' ? true : raw === 'false' ? false : bad('boolean');
    case 'list':
      if (Array.isArray(raw) && raw.every((item) => typeof item === 'string')) return raw.filter((item) => item !== '');
      if (typeof raw !== 'string') return bad('list');
      return raw
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item !== '');
    case 'text':
      return typeof raw === 'string' && raw.trim() !== '' ? raw : bad('text');
  }
}

const REASONS = {
  url: 'config.reasons.url',
  mode: 'config.reasons.mode',
  theme: 'config.reasons.theme',
  style: 'config.reasons.style',
  boolean: 'config.reasons.boolean',
  list: 'config.reasons.list',
  text: 'config.reasons.text',
} as const;

async function readJson(file: string): Promise<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(await readFile(file, 'utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Atomic write (a temp file, then rename), the user's files private. */
async function writeJson(file: string, value: unknown, privateFile: boolean): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, ...(privateFile ? { mode: 0o700 } : {}) });
  const temp = `${file}.${String(process.pid)}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, privateFile ? { mode: 0o600 } : {});
  await rename(temp, file);
}

/** Only the keys a place may hold, parsed; a bad value in a file is ignored (doctor reports the file). */
function pick(raw: Record<string, unknown>, scope: Scope): Values {
  const values: Values = {};
  for (const key of SETTING_KEYS) {
    if (!(key in raw) || !(SETTINGS[key].scopes as readonly Scope[]).includes(scope)) continue;
    try {
      values[key] = parseSetting(key, raw[key]);
    } catch {
      // Ignored: the file is the user's to fix, the default holds meanwhile.
    }
  }
  return values;
}

function projectsOf(user: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const projects = user['projects'];
  return typeof projects === 'object' && projects !== null ? (projects as Record<string, Record<string, unknown>>) : {};
}

type Env = Readonly<Record<string, string | undefined>>;

/** What a repository's old settings file is called once its contents are in the new one. */
export const MIGRATED_SUFFIX = '.migrated';

/**
 * L.14: a repository (anywhere, in or out of the projects root) whose settings were kept in an older data folder
 * (`<root>/.cuck/config.json`) has them read once into the project folder of today: copied to
 * `<root>/<PROJECT_DIR>/config.json` when that is not there, then the old file is renamed `config.json.migrated`
 * (nothing is deleted, and a second start finds nothing to do). Answers the folder it migrated from, or null.
 */
export async function migrateLegacyProjectConfig(paths: CliPaths, root: string): Promise<string | null> {
  const target = paths.projectConfig(root);
  if (
    await readFile(target, 'utf8').then(
      () => true,
      () => false,
    )
  )
    return null;
  for (const name of legacyDataFolders(PROJECT_DIR)) {
    const legacy = path.join(root, name, 'config.json');
    const text = await readFile(legacy, 'utf8').catch(() => null);
    if (text === null) continue;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      continue;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
    await writeJson(target, value, false);
    await rename(legacy, `${legacy}${MIGRATED_SUFFIX}`).catch(() => undefined);
    return name;
  }
  return null;
}

export async function loadConfig(paths: CliPaths, root: string, env: Env = process.env): Promise<LoadedConfig> {
  const user = await readJson(paths.userConfig);
  await migrateLegacyProjectConfig(paths, root).catch(() => null);
  const project = await readJson(paths.projectConfig(root));
  const layers: readonly (readonly [Scope | 'env', Values])[] = [
    ['global', pick(user, 'global')],
    ['project', pick(project, 'project')],
    ['local', pick(projectsOf(user)[root] ?? {}, 'local')],
    ['env', fromEnv(env)],
  ];
  const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  const sources: Record<string, Scope | 'env' | 'default'> = Object.fromEntries(
    SETTING_KEYS.map((key) => [key, 'default']),
  );
  for (const [scope, values] of layers) {
    for (const key of SETTING_KEYS) {
      const value = values[key];
      if (value === undefined) continue;
      const current = settings[key];
      settings[key] =
        SETTINGS[key].kind === 'list' && Array.isArray(current) && Array.isArray(value)
          ? [...new Set([...(current as string[]), ...(value as string[])])]
          : value;
      sources[key] = scope;
    }
  }
  return {
    settings: settings as unknown as Settings,
    sources: sources as LoadedConfig['sources'],
    files: { user: paths.userConfig, project: paths.projectConfig(root) },
  };
}

function fromEnv(env: Env): Values {
  const values: Values = {};
  const server = env[envName('SERVER')];
  if (server !== undefined && server !== '') values.server = parseSetting('server', server);
  const model = env[envName('MODEL')];
  if (model !== undefined && model !== '') values.model = model;
  return values;
}

/** The place `config set` writes to: the one asked for (it must be allowed), else the key's first. */
export function targetScope(key: SettingKey, asked: Scope | undefined): Scope {
  const scopes = SETTINGS[key].scopes as readonly Scope[];
  if (asked === undefined) return scopes[0] ?? 'global';
  if (!scopes.includes(asked)) throw usage(say('config.wrongScope', { key, scope: asked, scopes: scopes.join(', ') }));
  return asked;
}

async function edit(
  paths: CliPaths,
  root: string,
  scope: Scope,
  change: (values: Record<string, unknown>) => void,
): Promise<string> {
  if (scope === 'project') {
    const file = paths.projectConfig(root);
    const values = await readJson(file);
    change(values);
    await writeJson(file, values, false);
    return file;
  }
  const user = await readJson(paths.userConfig);
  if (scope === 'global') change(user);
  else {
    const projects = projectsOf(user);
    const local = projects[root] ?? {};
    change(local);
    user['projects'] = { ...projects, [root]: local };
  }
  await writeJson(paths.userConfig, user, true);
  return paths.userConfig;
}

export async function setSetting(
  paths: CliPaths,
  root: string,
  key: SettingKey,
  raw: string,
  asked?: Scope,
): Promise<{ readonly file: string; readonly value: Settings[SettingKey]; readonly scope: Scope }> {
  const scope = targetScope(key, asked);
  const value = parseSetting(key, raw);
  const file = await edit(paths, root, scope, (values) => {
    values[key] = value;
  });
  return { file, value, scope };
}

export async function unsetSetting(
  paths: CliPaths,
  root: string,
  key: SettingKey,
  asked?: Scope,
): Promise<{ readonly file: string; readonly scope: Scope }> {
  const scope = targetScope(key, asked);
  const file = await edit(paths, root, scope, (values) => {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- the key is one of SETTING_KEYS
    delete values[key];
  });
  return { file, scope };
}

/** A value as `config get` prints it. */
export function formatSetting(value: unknown): string {
  if (value === null) return '';
  if (Array.isArray(value)) return value.join(',');
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

/**
 * The environment variables the CLI reads (A5.15): one table, shown by `<command> env` and written up in
 * docs/recipes/cli-session-features.md. `{PREFIX}` is the brand's (`CUCK_CODE_` for the default brand), filled
 * from the brand. A test scans the CLI's sources for every `envName('X')` and fails when a variable is missing here,
 * so the table cannot fall behind the code. Values are never printed: a variable is shown as set or not set.
 */
import { ENV_PREFIX } from '../brand.ts';

export interface EnvVariable {
  /** The name, with `{PREFIX}` where the brand's prefix goes. */
  readonly name: string;
  /** What it does, one line. */
  readonly does: string;
  readonly secret?: true;
}

export const ENV_VARIABLES: readonly EnvVariable[] = [
  {
    name: '{PREFIX}_SERVER',
    does: 'The engine: `local` (the default) runs or attaches to this machine’s app engine, a URL reaches another one; the `server` setting is used when this is not set',
  },
  { name: '{PREFIX}_MODEL', does: 'The model to answer with; the `model` setting is used when this is not set' },
  { name: '{PREFIX}_CONFIG_DIR', does: 'Where settings live (default: the user config folder of the system)' },
  { name: '{PREFIX}_STATE_DIR', does: 'Where the session list, the audit log and saved feedback live' },
  {
    name: '{PREFIX}_APP_DIR',
    does: 'The app folder the local engine keeps its data in (default: the system’s application data folder)',
  },
  {
    name: '{PREFIX}_ENGINE_ROOT',
    does: 'The server tree the local engine starts from (default: the one beside the CLI)',
  },
  {
    name: '{PREFIX}_WEB_ROOT',
    does: '`serve`: the built web page to serve on the network (also read as LAN_WEB_ROOT)',
  },
  {
    name: '{PREFIX}_ANTHROPIC_API_KEY',
    does: 'An Anthropic key local mode pays with; wins over ANTHROPIC_API_KEY (any one vendor key is enough)',
    secret: true,
  },
  {
    name: 'ANTHROPIC_API_KEY',
    does: 'An Anthropic key local mode pays with when {PREFIX}_ANTHROPIC_API_KEY is not set (any one vendor key is enough)',
    secret: true,
  },
  { name: 'ANTHROPIC_BASE_URL', does: 'A compatible gateway for local mode (default: the vendor’s API)' },
  {
    name: 'FIREWORKS_API_KEY',
    does: 'A Fireworks AI key local mode pays with (any one vendor key is enough)',
    secret: true,
  },
  { name: 'FIREWORKS_BASE_URL', does: 'Fireworks’ API base for local mode (default: the vendor’s API)' },
  {
    name: 'OPENAI_API_KEY',
    does: 'An OpenAI or OpenAI-compatible key local mode pays with (any one vendor key is enough)',
    secret: true,
  },
  { name: 'OPENAI_BASE_URL', does: 'The OpenAI-compatible server for local mode (default: OpenAI’s API)' },
  {
    name: '{PREFIX}_VAULT_PASSPHRASE',
    does: '`import`: the passphrase of a sealed vault (CC_VAULT_PASSPHRASE is read when this is not set)',
    secret: true,
  },
  { name: '{PREFIX}_MOCK_SCENARIO', does: 'With `--mock`: the scripted scenario the mock agent plays' },
  {
    name: '{PREFIX}_ENGINE_RUN',
    does: 'Set to `1` by the app on its own Claude Code runs: `claude hook` stays silent there (the run already has the memory block)',
  },
  { name: 'NO_COLOR', does: 'Any non-empty value turns colours off' },
  {
    name: 'FORCE_COLOR',
    does: '0 turns colours off; 1, 2 or 3 force that many levels even when output is not a terminal',
  },
  {
    name: 'COLORFGBG',
    does: 'Read to tell a light terminal from a dark one when the `theme` setting is `auto` and the terminal did not answer when asked for its background',
  },
  {
    name: '{PREFIX}_ASCII',
    does: '`1` draws plain ASCII signs (`<o>`, `-`, `x`) instead of the brand glyphs (`<●>`, `▪`, `✕`), `0` forces the glyphs; by default the locale and terminal decide',
  },
  {
    name: 'XDG_CONFIG_HOME',
    does: 'Linux and macOS: where the config folder goes when {PREFIX}_CONFIG_DIR is not set',
  },
  { name: 'XDG_STATE_HOME', does: 'Linux and macOS: where the state folder goes when {PREFIX}_STATE_DIR is not set' },
  { name: 'XDG_DATA_HOME', does: 'Linux: where the app folder goes when {PREFIX}_APP_DIR is not set' },
  { name: 'APPDATA', does: 'Windows: the base of the config folder and the app folder' },
  { name: 'LOCALAPPDATA', does: 'Windows: the base of the state folder' },
  {
    name: 'CUCK_LONG_LIVED_MEMORY',
    does: 'The memory cap of a background process the agent starts (for example 16G; default: half the machine)',
  },
  {
    name: 'CUCK_WORKER_LEASE_PREFIX',
    does: '`worker`: the command line a worker puts in front of every command it runs, for a memory gate',
  },
];

const nameOf = (variable: EnvVariable, prefix: string): string => variable.name.replaceAll('{PREFIX}', prefix);

export type EnvLookup = Readonly<Record<string, string | undefined>>;

/** One line per variable: name, set or not, what it does. A secret's value is never read into the line. */
export function formatEnvReference(env: EnvLookup, prefix: string = ENV_PREFIX): string {
  const names = ENV_VARIABLES.map((variable) => nameOf(variable, prefix));
  const width = Math.max(...names.map((name) => name.length));
  return ENV_VARIABLES.map((variable, index) => {
    const name = names[index] ?? '';
    const value = env[name];
    const state = value !== undefined && value !== '' ? 'set    ' : 'not set';
    return `${name.padEnd(width)}  ${state}  ${variable.does.replaceAll('{PREFIX}', prefix)}`;
  }).join('\n');
}

/** The suffixes of every `envName('X')` in a source text (the drift guard's scan). */
export function envSuffixesIn(source: string): string[] {
  const code = source
    .split('\n')
    .filter((line) => !/^\s*(\/\*|\*|\/\/)/.test(line))
    .join('\n');
  return [...code.matchAll(/envName\(\s*['"]([A-Z0-9_]+)['"]\s*\)/g)].map((match) => match[1] ?? '');
}

/** The suffixes the table covers (`{PREFIX}_X` → `X`). */
export function coveredSuffixes(): ReadonlySet<string> {
  return new Set(
    ENV_VARIABLES.flatMap((variable) =>
      variable.name.startsWith('{PREFIX}_') ? [variable.name.slice('{PREFIX}_'.length)] : [],
    ),
  );
}

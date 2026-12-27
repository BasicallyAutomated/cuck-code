/**
 * The environment a hermetic run gets (A3.29): built from nothing, never from the parent minus a few names. Only the
 * variables a test needs to find its tools and speak a language are inherited; everything else (tokens, the SSH agent,
 * the desktop's display and bus, BROWSER, keychains, cloud credentials) is left behind. Home, temp and the XDG folders
 * point into the run's folder, BROWSER and the openers on PATH are the recording shims, and the network goes through
 * the run's egress proxy.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CONTROL, CONTROL_NAMES } from './types.ts';

/** Inherited as they are: where tools are, how text is shown, the locale. Nothing here carries a secret. */
export const INHERITED: readonly string[] = [
  'PATH',
  'Path',
  'PATHEXT',
  'SystemRoot',
  'SYSTEMROOT',
  'windir',
  'ComSpec',
  'COMSPEC',
  'SystemDrive',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'CommonProgramFiles',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'OS',
  'LANG',
  'LANGUAGE',
  'LC_ALL',
  'LC_CTYPE',
  'LC_MESSAGES',
  'TZ',
  'TERM',
  'COLORTERM',
  'NO_COLOR',
  'FORCE_COLOR',
  'CI',
  'NODE_ENV',
  'SHELL',
  'USER',
  'LOGNAME',
  'USERNAME',
];

/** Named here so a review sees them go: the variables that open a window, reach a desktop or carry a credential. */
export const STRIPPED_EXAMPLES: readonly string[] = [
  'BROWSER',
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XAUTHORITY',
  'DBUS_SESSION_BUS_ADDRESS',
  'SSH_AUTH_SOCK',
  'GPG_AGENT_INFO',
  'GNOME_KEYRING_CONTROL',
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'NPM_TOKEN',
  'AWS_ACCESS_KEY_ID',
  'ANTHROPIC_API_KEY',
];

export interface RunLayout {
  readonly runDir: string;
  readonly home: string;
  readonly tmp: string;
  readonly runtime: string;
  readonly shims: string;
  readonly log: string;
}

export function runLayout(runDir: string): RunLayout {
  return {
    runDir,
    home: path.join(runDir, 'home'),
    tmp: path.join(runDir, 'tmp'),
    runtime: path.join(runDir, 'runtime'),
    shims: path.join(runDir, 'shims'),
    log: path.join(runDir, 'breaches.jsonl'),
  };
}

export interface EnvInputs {
  readonly layout: RunLayout;
  readonly realHome: string;
  /** Writable roots for the guard: the cwd, the run folder, a git directory. */
  readonly roots: readonly string[];
  readonly readable: readonly string[];
  readonly hosts: readonly string[];
  /** The guard module (./preload.ts) as a path. */
  readonly preload: string;
  /** Passed on purpose by the caller. */
  readonly extra?: Readonly<Record<string, string>>;
}

/** Only the memory flags of the parent's NODE_OPTIONS survive (never a --require or --import of its own). */
function memoryFlags(nodeOptions: string | undefined): string[] {
  return (nodeOptions ?? '').split(/\s+/).filter((flag) => /^--max-(old|semi)-space-size=\d+$/.test(flag));
}

export function hermeticEnv(parent: NodeJS.ProcessEnv, inputs: EnvInputs): Record<string, string> {
  const { layout } = inputs;
  const env: Record<string, string> = {};
  for (const name of INHERITED) {
    const value = parent[name];
    if (value !== undefined && !CONTROL_NAMES.includes(name)) env[name] = value;
  }
  const pathKey = 'Path' in env && !('PATH' in env) ? 'Path' : 'PATH';
  env[pathKey] = [layout.shims, env[pathKey] ?? ''].filter((part) => part !== '').join(path.delimiter);
  const config = path.join(layout.home, '.config');
  Object.assign(env, {
    HOME: layout.home,
    USERPROFILE: layout.home,
    HOMEDRIVE: '',
    HOMEPATH: layout.home,
    APPDATA: path.join(layout.home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(layout.home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: config,
    XDG_DATA_HOME: path.join(layout.home, '.local', 'share'),
    XDG_STATE_HOME: path.join(layout.home, '.local', 'state'),
    XDG_CACHE_HOME: path.join(layout.home, '.cache'),
    XDG_RUNTIME_DIR: layout.runtime,
    TMPDIR: layout.tmp,
    TMP: layout.tmp,
    TEMP: layout.tmp,
    // The recording opener: a tool that honours BROWSER runs the shim, never a browser.
    BROWSER: path.join(layout.shims, process.platform === 'win32' ? 'xdg-open.cmd' : 'xdg-open'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    NO_PROXY: 'localhost,127.0.0.1,::1',
    no_proxy: 'localhost,127.0.0.1,::1',
    NODE_USE_ENV_PROXY: '1',
    NODE_OPTIONS: [`--import=${pathToFileURL(inputs.preload).href}`, ...memoryFlags(parent['NODE_OPTIONS'])].join(' '),
    [CONTROL.log]: layout.log,
    [CONTROL.roots]: JSON.stringify(inputs.roots),
    [CONTROL.readable]: JSON.stringify(inputs.readable),
    [CONTROL.home]: inputs.realHome,
    [CONTROL.hosts]: JSON.stringify(inputs.hosts),
    [CONTROL.preload]: inputs.preload,
  });
  for (const [name, value] of Object.entries(inputs.extra ?? {})) {
    if (!CONTROL_NAMES.includes(name)) env[name] = value;
  }
  return env;
}

/** Points the run at its egress proxy (the launcher learns the port only once the relay listens). */
export function withProxy(env: Readonly<Record<string, string>>, proxy: string | null): Record<string, string> {
  if (proxy === null) return { ...env };
  const url = `http://${proxy}`;
  return {
    ...env,
    HTTP_PROXY: url,
    HTTPS_PROXY: url,
    http_proxy: url,
    https_proxy: url,
    ALL_PROXY: url,
    [CONTROL.proxy]: proxy,
  };
}

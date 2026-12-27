/**
 * Environment scrubbing: a command sees an allowlisted base of the host's environment (what programs need to run:
 * PATH, HOME, locale, temp dirs, the Windows system variables), the variables the call asked for, and the host's
 * explicit `passthrough` names — never a variable whose name looks like a secret (tokens, keys, passwords, cloud
 * credentials, the SSH agent socket) unless the host config passes it through by name.
 */

/** Taken from the host's environment when present. */
export const BASE_ENV_NAMES: readonly string[] = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LANGUAGE',
  'TERM',
  'COLORTERM',
  'TMPDIR',
  'TMP',
  'TEMP',
  'TZ',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'XDG_RUNTIME_DIR',
  // Windows: programs fail without these.
  'SystemRoot',
  'SYSTEMROOT',
  'SystemDrive',
  'ComSpec',
  'COMSPEC',
  'PATHEXT',
  'WINDIR',
  'windir',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'ProgramData',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'CommonProgramFiles',
  'HOMEDRIVE',
  'HOMEPATH',
  'NUMBER_OF_PROCESSORS',
  'OS',
  'PROCESSOR_ARCHITECTURE',
];

/** Set for every command: no interactive prompts or pagers waiting for a terminal that is not there. */
export const FIXED_ENV: Readonly<Record<string, string>> = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_PAGER: 'cat',
  PAGER: 'cat',
};

const SECRET_NAME =
  /(TOKEN|SECRET|PASSW(OR)?D|PASSPHRASE|CREDENTIAL|PRIVATE|API_?KEY|ACCESS_?KEY|(^|_)KEY($|_)|(^|_)AUTH|SESSION|COOKIE|^AWS_|^AZURE_|^GCP_|^GOOGLE_APPLICATION|^SSH_AUTH_SOCK$|^GPG_AGENT|^NPM_CONFIG__AUTH|^DOCKER_AUTH)/i;

export function isSecretName(name: string): boolean {
  return SECRET_NAME.test(name);
}

export interface EnvPolicyOptions {
  /** Host variables passed through by name (even secret-looking ones: an explicit decision). */
  readonly passthrough?: readonly string[];
}

export class EnvPolicy {
  readonly #passthrough: ReadonlySet<string>;

  constructor(options: EnvPolicyOptions = {}) {
    this.#passthrough = new Set(options.passthrough ?? []);
  }

  /** The environment a command gets. */
  build(
    hostEnv: Readonly<Record<string, string | undefined>>,
    requested: Readonly<Record<string, string>> = {},
  ): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(hostEnv)) {
      if (value === undefined) continue;
      const base = BASE_ENV_NAMES.includes(name) || name.startsWith('LC_');
      if ((base && !isSecretName(name)) || this.#passthrough.has(name)) env[name] = value;
    }
    for (const [name, value] of Object.entries(requested)) {
      if (!isSecretName(name) || this.#passthrough.has(name)) env[name] = value;
    }
    return { ...env, ...FIXED_ENV };
  }
}

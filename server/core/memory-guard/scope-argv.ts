/**
 * The pure half of the engine launcher (./launch.ts): sizes, and the argv that starts a command in a capped scope of
 * its own with no swap. Kept apart so importing it never runs the launcher.
 */
/** Set on the engine's environment once it runs in the scope this launcher made. */
export const ENGINE_SCOPE_ENV = 'CUCK_ENGINE_SCOPE';

const UNITS: Readonly<Record<string, number>> = { '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3, t: 1024 ** 4 };

/** `4G`, `512M`, `1.5g`, `1073741824` → bytes; null when it is not a size. */
export function parseBytes(text: string): number | null {
  const match = /^\s*([0-9]+(?:\.[0-9]+)?)\s*([kmgt]?)i?b?\s*$/i.exec(text);
  if (match === null) return null;
  const scale = UNITS[(match[2] ?? '').toLowerCase()];
  if (scale === undefined) return null;
  const bytes = Math.floor(Number(match[1]) * scale);
  return bytes > 0 ? bytes : null;
}

export interface CappedLaunch {
  readonly memoryBytes: number;
  /** Running as root: the system manager's scope, else the user's (`--user`). */
  readonly root: boolean;
  readonly unit: string;
  readonly command: readonly string[];
}

/** The argv that starts `command` in its own capped scope with no swap. */
export function cappedArgv(launch: CappedLaunch): readonly string[] {
  return [
    'systemd-run',
    ...(launch.root ? [] : ['--user']),
    '--scope',
    '--quiet',
    '--collect',
    `--unit=${launch.unit}`,
    '-p',
    `MemoryMax=${String(Math.floor(launch.memoryBytes))}`,
    '-p',
    'MemorySwapMax=0',
    '--',
    ...launch.command,
  ];
}

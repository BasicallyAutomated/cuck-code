/**
 * Puts the scripted stand-ins on disk as executables named like the real binaries (`claude`, `opencode`), so the
 * adapters spawn them exactly as they would spawn the real ones. POSIX only (a shell script that runs this Node).
 */
import { chmod, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS = {
  claude: fileURLToPath(new URL('./stand-in-claude.ts', import.meta.url)),
  opencode: fileURLToPath(new URL('./stand-in-opencode.ts', import.meta.url)),
  codex: fileURLToPath(new URL('./stand-in-codex.ts', import.meta.url)),
} as const;

/**
 * Writes `<dir>/<name>`, which runs the stand-in with this Node. Returns its path. `env` is set by the wrapper itself
 * (after the adapter has chosen the engine's environment), for a stand-in's own settings such as a recording.
 */
export async function standInBinary(
  dir: string,
  name: keyof typeof SCRIPTS,
  env: Readonly<Record<string, string>> = {},
): Promise<string> {
  const path = join(dir, name);
  const node = process.execPath;
  const exports = Object.entries(env)
    .map(([key, value]) => `export ${key}='${value.replace(/'/g, `'\\''`)}'\n`)
    .join('');
  await writeFile(path, `#!/bin/sh\n${exports}exec '${node}' --no-warnings '${SCRIPTS[name]}' "$@"\n`);
  await chmod(path, 0o755);
  return path;
}

/** Signs a stand-in account folder in, as the real binary does after its own `/login` (the owner does it for real). */
export async function standInSignIn(configDir: string, account: string, token: string): Promise<void> {
  await writeFile(join(configDir, '.credentials.json'), JSON.stringify({ account, token }), { mode: 0o600 });
}

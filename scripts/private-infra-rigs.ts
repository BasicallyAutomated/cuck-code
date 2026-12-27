/**
 * Rig names for the build scripts that drive real machines (the gate's shards, the destructive verifies on a
 * scratch VM). The shipped scripts never spell a machine: they ask for a ROLE here and get, in order,
 *   1. the environment variable of that name (CI, a person's shell);
 *   2. the owner's rig file, scripts/private-infra.local.json `rigs` (never ships; docs/release.md);
 *   3. the neutral default below, which suits a fresh checkout and names nobody's machine.
 *
 * Usage from TypeScript: `rig('RIG_SCRATCH')`. From a shell: `eval "$(node scripts/private-infra-rigs.ts --sh)"`
 * sets every RIG_* variable that is not already set.
 */
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/paths.ts';
import { readTerms, TERMS_FILE } from './private-infra.ts';

/** The roles, with a default that names nobody's machine. */
export const RIG_DEFAULTS = {
  /** The main Linux build host (Docker, the most memory). */
  RIG_LINUX_HOST: 'linux-host',
  /** A second Linux machine for load-sensitive and Docker shards. */
  RIG_LINUX_VM: 'ci-vm',
  /** A Linux distro under WSL2 on a Windows PC (no Docker). */
  RIG_LINUX_WSL: 'wsl-rig',
  /** The hypervisor that holds the scratch VM (ssh alias; it runs `qm`). */
  RIG_HYPERVISOR: 'hypervisor',
  /** The disposable VM for destructive verifies (ssh alias). */
  RIG_SCRATCH: 'scratch-vm',
  /** Its id on the hypervisor (empty: no rollback, the verify refuses to start). */
  RIG_SCRATCH_VMID: '',
  /** The job dispatcher (`rq`), on PATH by default. */
  RIG_DISPATCHER: 'rq',
  /** The dispatcher's own name for the WSL rig (what `rq --avoid` takes), which need not be its host name. */
  RIG_DISPATCHER_WSL: 'wsl-rig',
  /** Where the build lead keeps its shared files (locks, ledger fragments). */
  RIG_LEAD_DIR: path.join(process.env['TMPDIR'] ?? '/tmp', 'build-lead'),
} as const satisfies Record<string, string>;

export type RigRole = keyof typeof RIG_DEFAULTS;

export function rigs(
  root: string = REPO_ROOT,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Record<RigRole, string> {
  const owner = readTerms(root, path.join(root, TERMS_FILE)).rigs ?? {};
  const out = {} as Record<RigRole, string>;
  for (const role of Object.keys(RIG_DEFAULTS) as RigRole[]) {
    const fromEnv = env[role];
    out[role] = fromEnv !== undefined && fromEnv !== '' ? fromEnv : (owner[role] ?? RIG_DEFAULTS[role]);
  }
  return out;
}

export const rig = (role: RigRole, root: string = REPO_ROOT): string => rigs(root)[role];

/** `export RIG_X='value'` lines for `eval` in a shell (the environment already won in `rigs`). */
export function shellAssignments(values: Readonly<Record<RigRole, string>>): string {
  const quote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;
  return (Object.keys(values) as RigRole[]).map((role) => `export ${role}=${quote(values[role])}`).join('\n');
}

function main(): void {
  const { values } = parseArgs({ options: { sh: { type: 'boolean' }, root: { type: 'string' } } });
  const root = values.root === undefined ? REPO_ROOT : path.resolve(values.root);
  const resolved = rigs(root);
  if (values.sh === true) console.log(shellAssignments(resolved));
  else console.log(JSON.stringify(resolved, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();

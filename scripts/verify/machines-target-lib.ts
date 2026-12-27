/**
 * The shared half of the disposable-target proofs (scripts/verify/machines-target.ts): the one target they may
 * use, its lock, ssh/scp, and the source MUTANTS (a file rewritten for a moment and restored, the way
 * scripts/verify/machines.ts does it, so never two runs at once in one tree).
 *
 * The target is the scratch VM (RIG_SCRATCH, RIG_SCRATCH_VMID: scripts/private-infra-rigs.ts), shared with other lanes: every session on it holds
 * `flock` on CC_SCRATCH_LOCK, and the run ends with the rollback to its `clean` snapshot unless `--keep` is given.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../lib/paths.ts';
import { rig } from '../private-infra-rigs.ts';

/** The only machine these proofs touch: never a build host, the Windows PC or another VM on the hypervisor. */
export const TARGET = rig('RIG_SCRATCH');
export const TARGET_VMID = rig('RIG_SCRATCH_VMID');
const HYPERVISOR = rig('RIG_HYPERVISOR');
/** The lock every session on the target shares (its path: docs/architecture/machines.md § On the disposable target). */
export const LOCK_FILE = process.env['CC_SCRATCH_LOCK'] ?? '';

/** Re-runs this script under the target's lock (the lock is held for the whole run, the rollback included). */
export function holdLockOrReexec(script: string, argv: readonly string[]): void {
  if (process.env['CC_SCRATCH_LOCK_HELD'] === '1') return;
  if (LOCK_FILE === '') {
    process.stderr.write(
      'set CC_SCRATCH_LOCK to the shared lock file of the target (docs/architecture/machines.md § On the disposable target)\n',
    );
    process.exit(2);
  }
  const result = spawnSync('flock', ['-w', '3600', LOCK_FILE, process.execPath, script, ...argv], {
    stdio: 'inherit',
    env: { ...process.env, CC_SCRATCH_LOCK_HELD: '1' },
  });
  process.exit(result.status ?? 1);
}

export interface Remote {
  /** Runs `command` in a login-less shell on the target; answers its exit code and output (stdout + stderr). */
  sh(command: string, timeoutMs?: number): { readonly code: number; readonly out: string };
  /** Copies a local folder's CONTENTS into `remoteDir` (created). */
  put(localDir: string, remoteDir: string): void;
}

export const remote: Remote = {
  sh(command, timeoutMs = 300_000) {
    const result = spawnSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', TARGET, command], {
      encoding: 'utf8',
      timeout: timeoutMs,
    });
    return { code: result.status ?? 255, out: `${result.stdout}${result.stderr}` };
  },
  put(localDir, remoteDir) {
    execFileSync('ssh', ['-o', 'BatchMode=yes', TARGET, `mkdir -p '${remoteDir}'`], { timeout: 60_000 });
    execFileSync('scp', ['-q', '-r', '-o', 'BatchMode=yes', `${localDir}/.`, `${TARGET}:${remoteDir}/`], {
      timeout: 600_000,
    });
  },
};

/** Starts the scratch VM when it is stopped and waits for ssh (it is `onboot 0`). */
export function ensureTargetUp(): void {
  const status = execFileSync('ssh', ['-o', 'BatchMode=yes', HYPERVISOR, `qm status ${TARGET_VMID}`], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (!status.includes('running'))
    execFileSync('ssh', ['-o', 'BatchMode=yes', HYPERVISOR, `qm start ${TARGET_VMID}`], { timeout: 120_000 });
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (remote.sh('true', 20_000).code === 0) return;
    spawnSync('sleep', ['5']);
  }
  throw new Error(`${TARGET} does not answer on ssh`);
}

/** Back to the `clean` snapshot (the VM is left stopped). */
export function rollbackTarget(): void {
  execFileSync('ssh', ['-o', 'BatchMode=yes', HYPERVISOR, `qm rollback ${TARGET_VMID} clean`], {
    stdio: 'inherit',
    timeout: 300_000,
  });
}

export interface Mutant {
  readonly name: string;
  /** Repository-relative. */
  readonly file: string;
  readonly from: string;
  readonly to: string;
}

/** Runs `body` with the mutant applied to the tree, and always restores the file. */
export async function withMutant<T>(mutant: Mutant, body: () => Promise<T>): Promise<T> {
  const file = path.join(REPO_ROOT, mutant.file);
  const original = readFileSync(file, 'utf8');
  if (!original.includes(mutant.from)) throw new Error(`mutant "${mutant.name}": its text is not in ${mutant.file}`);
  writeFileSync(file, original.replace(mutant.from, mutant.to));
  try {
    return await body();
  } finally {
    writeFileSync(file, original);
  }
}

/** The mutant's text applied to a copy (`from` must be there). */
export function mutated(text: string, mutant: Mutant): string {
  if (!text.includes(mutant.from)) throw new Error(`mutant "${mutant.name}": its text is not in ${mutant.file}`);
  return text.replace(mutant.from, mutant.to);
}

let failures = 0;
export function check(ok: boolean, what: string): boolean {
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${what}\n`);
  if (!ok) failures += 1;
  return ok;
}
export const failed = (): number => failures;

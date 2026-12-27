/**
 * Test fixture: the DISPOSABLE SSH target (the scratch VM, the `scratch-vm` alias; never the owner's routers, NAS or
 * hypervisors, never the build host or the CI VM). It authorizes a key made for one suite on the target, reads the target's host key
 * over the alias's own (already pinned) connection, plants and checks files, and removes what it added. Test-only:
 * nothing in the server imports it. Roll the VM back afterwards: `ssh $RIG_HYPERVISOR qm rollback $RIG_SCRATCH_VMID clean`.
 *
 *   CC_SSH_TARGET=$RIG_SCRATCH   run the proofs against it (they are skipped otherwise)
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { rig } from '../../../scripts/private-infra-rigs.ts';

/** The scratch VM's ssh alias (RIG_SCRATCH, scripts/private-infra-rigs.ts): the one target these proofs may use. */
const TARGETS = new Set([rig('RIG_SCRATCH')]);

export const sshTargetUnderTest = (): string | null => {
  const target = process.env['CC_SSH_TARGET'];
  if (target === undefined || target === '') return null;
  if (!TARGETS.has(target)) throw new Error(`CC_SSH_TARGET may only name the disposable target, not ${target}`);
  return target;
};

export interface Scratch {
  /** The address and login the worker dials (from the alias's own configuration). */
  readonly host: string;
  readonly user: string;
  readonly port: number;
  /** The device's real ed25519 host key line, read over the alias's pinned connection. */
  readonly hostKey: string;
  /** A unique marker for this suite's files and processes on the target. */
  readonly mark: string;
  /** Runs a command on the target over the alias (checks from outside the system under test). */
  readonly sh: (command: string) => string;
  readonly cleanUp: () => void;
}

export function keypair(dir: string, name: string): { readonly secret: string; readonly pub: string } {
  const file = path.join(dir, name);
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', file]);
  return { secret: readFileSync(file, 'utf8'), pub: readFileSync(`${file}.pub`, 'utf8').trim() };
}

/** Authorizes `pub` for the alias's login on the target, under a marker the clean-up removes. */
export function scratchTarget(alias: string, pub: string): Scratch {
  const sh = (command: string): string =>
    execFileSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', alias, command], {
      encoding: 'utf8',
      timeout: 60_000,
    }).trim();
  const config = execFileSync('ssh', ['-G', alias], { encoding: 'utf8' });
  const field = (name: string): string => new RegExp(`^${name} (.+)$`, 'm').exec(config)?.[1]?.trim() ?? '';
  const mark = `cc47m${randomBytes(6).toString('hex')}`;
  sh(`umask 077; mkdir -p ~/.ssh; printf '%s\\n' '${pub} ${mark}' >> ~/.ssh/authorized_keys`);
  return {
    host: field('hostname'),
    user: field('user'),
    port: Number(field('port') || '22'),
    hostKey: sh('cat /etc/ssh/ssh_host_ed25519_key.pub'),
    mark,
    sh,
    cleanUp: () => {
      try {
        sh(`sed -i '/${mark}/d' ~/.ssh/authorized_keys; rm -rf /tmp/${mark}*; pkill -f ${mark} || true`);
      } catch {
        // The target may already be gone (rolled back): nothing to remove there.
      }
    },
  };
}

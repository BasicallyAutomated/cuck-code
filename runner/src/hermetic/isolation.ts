/**
 * The namespace a hermetic run gets when this machine can make one (A3.29): bubblewrap in an unprivileged user
 * namespace, with
 *
 *  - no network but loopback (`--unshare-net`): the run's egress proxy, reached through a socket in its folder, is
 *    the only way out, for every program, not only Node;
 *  - the whole filesystem read-only, except the cwd, the run's folder and the declared writable folders;
 *  - the real home replaced by an empty folder of the run (its "trap": what lands there was a breach), with only the
 *    declared folders inside it (the cwd, Node's own install, a tool cache) bound back;
 *  - /tmp replaced by the run's own temp folder.
 *
 * Without bubblewrap (macOS, Windows, a kernel that refuses user namespaces) a run falls back to the environment and
 * the in-process guards, and its report says so.
 */
import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);

let probed: Promise<string | null> | null = null;

/** The bubblewrap binary when it can really make a namespace here (probed once per process), else null. */
export function namespaceTool(): Promise<string | null> {
  probed ??= (async () => {
    if (process.platform !== 'linux') return null;
    for (const candidate of ['/usr/bin/bwrap', '/bin/bwrap', '/usr/local/bin/bwrap']) {
      try {
        await access(candidate);
        await run(candidate, ['--ro-bind', '/', '/', '--unshare-net', '--die-with-parent', '--', '/bin/true'], {
          timeout: 10_000,
        });
        return candidate;
      } catch {
        // Not here, or the kernel refused the namespace (Ubuntu's AppArmor restriction, a container).
      }
    }
    return null;
  })();
  return probed;
}

export interface NamespacePlan {
  readonly realHome: string;
  /** Replaces the real home. */
  readonly trap: string;
  /** Replaces /tmp. */
  readonly tmp: string;
  /** Writable inside (the cwd, the run's folder, a git directory, the proxy's socket folder). */
  readonly writable: readonly string[];
  /** Read-only inside even when under the home (Node's install, a tool cache). */
  readonly readable: readonly string[];
}

/** bubblewrap's arguments, in mount order: the later binds sit on top of the trap and the read-only root. */
export function bwrapArgs(plan: NamespacePlan): string[] {
  const args = [
    '--die-with-parent',
    '--unshare-net',
    '--ro-bind',
    '/',
    '/',
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    '--bind',
    plan.tmp,
    '/tmp',
    '--bind',
    plan.trap,
    plan.realHome,
  ];
  // A folder under another is bound after it, so nesting works whichever way the caller listed them.
  const byDepth = (list: readonly string[]) => [...list].sort((a, b) => a.length - b.length);
  for (const folder of byDepth(plan.readable)) args.push('--ro-bind-try', folder, folder);
  for (const folder of byDepth(plan.writable)) args.push('--bind', folder, folder);
  return args;
}

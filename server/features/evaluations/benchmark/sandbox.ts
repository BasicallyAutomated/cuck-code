/**
 * The path sandbox of a benchmark trial (A5.43; docs/architecture/end-task-benchmark.md § Isolation): ./isolation.ts
 * makes the tree's own `.git` hold no future, but an agent's commands run on THIS machine, where the future is lying
 * about: the owner's live checkouts (each holds the reference commit and everything after it), the bare mirrors, the
 * hidden judges in this repository's corpus, and earlier trials' trees. So every command an attempt runs (the bash
 * loop's, the app's tool host's) and every judge run goes through bubblewrap with a view of the machine where those
 * are not there:
 *
 *   /                  read-only (the system's toolchain: /usr, /etc, the interpreters)
 *   /tmp               a private, empty tmpfs
 *   hidden             an empty tmpfs over each: every home folder, /mnt, /media, /srv, /run/user, plus the run's
 *                      cache, work and corpus folders and the repositories themselves wherever they are
 *   exposed            read-only again inside a hidden one: the node install, the pnpm store, a bench venv
 *   the tree           read-write at its own path (what its setup installed is fingerprinted at the base and rebuilt
 *                      before the judge when changed: ./tree-guard.ts; read-only would break the runners' caches)
 *   writable           read-write: a judge's report folder
 *
 * Network stays (a setup may need the local registry). A tree whose own path sits inside a hidden folder (every tree:
 * the work folder is hidden) is bound back after the hide, which bubblewrap applies in order.
 *
 * `outsidePaths` reads an attempt's transcript for absolute paths in the hidden places, outside the tree (an attempt
 * that TRIED to read the owner's checkout is marked, even though the sandbox showed it nothing).
 */
import { homedir } from 'node:os';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { run } from './isolation.ts';
import { REPO_PATHS } from './repo-tasks.ts';

export interface SandboxSpec {
  /** Folders hidden by an empty tmpfs (missing ones are skipped). */
  readonly hide: readonly string[];
  /** Folders (or files) made visible again, read-only (missing ones are skipped). */
  readonly expose: readonly string[];
}

/** A sandbox for one tree: the argv prefix a command runs behind. */
export interface TreeSandbox {
  readonly tree: string;
  /** `bwrap … --` for a command; `writable` are bound read-write too (a judge's report folder). */
  prefix(writable?: readonly string[]): readonly string[];
}

/** The machine's places a trial never sees (besides the run's own folders, added by the caller). */
export function defaultHidden(): string[] {
  return [...new Set([homedir(), '/home', '/root', '/mnt', '/media', '/srv', '/run/user', '/var/tmp'])];
}

/** The toolchain inside hidden places a command still needs: the running node's install and the pnpm store. */
export function defaultExposed(): string[] {
  const nodePrefix = path.dirname(path.dirname(process.execPath));
  const home = homedir();
  return [
    nodePrefix,
    path.join(home, '.local', 'share', 'pnpm'),
    path.join(home, '.cache', 'node', 'corepack'),
    path.join(home, '.local', 'bin'),
  ];
}

/** A run's sandbox: the machine's hidden places plus the repositories, the run's own folders and this repository. */
export function benchSandboxSpec(own: readonly string[]): SandboxSpec {
  return { hide: [...defaultHidden(), ...Object.values(REPO_PATHS), ...own], expose: defaultExposed() };
}

const present = (paths: readonly string[]): string[] =>
  [...new Set(paths.map((entry) => path.resolve(entry)))].filter((entry) => existsSync(entry));

/** Whether bubblewrap runs here (a user namespace is allowed, the binary is there). */
export async function sandboxAvailable(): Promise<boolean> {
  const out = await run('bwrap', ['--ro-bind', '/', '/', '--dev', '/dev', '--', '/bin/true'], {
    cwd: '/',
    timeoutMs: 10_000,
  });
  return out.code === 0;
}

/** The sandbox of `tree`. */
export function treeSandbox(tree: string, spec: SandboxSpec): TreeSandbox {
  const root = path.resolve(tree);
  // A hidden folder inside the tree would hide the tree's own files: never (the tree is bound back after anyway).
  const hide = present(spec.hide).filter((entry) => entry !== root && !entry.startsWith(`${root}${path.sep}`));
  const expose = present(spec.expose);
  return {
    tree: root,
    prefix(writable = []) {
      const argv = [
        'bwrap',
        '--die-with-parent',
        '--new-session',
        '--ro-bind',
        '/',
        '/',
        '--dev',
        '/dev',
        '--proc',
        '/proc',
        '--tmpfs',
        '/tmp',
      ];
      for (const entry of hide) argv.push('--tmpfs', entry);
      for (const entry of expose) argv.push('--ro-bind', entry, entry);
      argv.push('--bind', root, root);
      for (const entry of present(writable)) argv.push('--bind', entry, entry);
      // The run's own TMPDIR is hidden (it lives under a hidden folder): temporary files go to the private /tmp.
      argv.push('--setenv', 'TMPDIR', '/tmp', '--setenv', 'TMP', '/tmp', '--setenv', 'TEMP', '/tmp');
      argv.push('--chdir', root, '--');
      return argv;
    },
  };
}

const ABSOLUTE = /(?:^|[\s'"`=(:,[<>|;&])(\/[^\s'"`),;\]<>|&]+)/g;

/**
 * Absolute paths an attempt's transcript names inside a `watched` folder (the hidden ones: the owner's checkouts, the
 * mirrors, the corpus, other trees), outside `tree` and outside `allowed` (the exposed toolchain), at most `limit`
 * of them, each once.
 */
export function outsidePaths(
  transcript: string,
  tree: string,
  places: { readonly watched?: readonly string[]; readonly allowed?: readonly string[] } = {},
  limit = 10,
): readonly string[] {
  const root = path.resolve(tree);
  const under = (file: string, folder: string): boolean => file === folder || file.startsWith(`${folder}/`);
  const watched = (places.watched ?? defaultHidden()).map((entry) => path.resolve(entry));
  const allowed = (places.allowed ?? []).map((entry) => path.resolve(entry));
  const out = new Set<string>();
  for (const match of transcript.matchAll(ABSOLUTE)) {
    const found = (match[1] ?? '').replace(/[.:]+$/, '');
    if (found === '' || under(found, root)) continue;
    if (!watched.some((folder) => under(found, folder))) continue;
    if (allowed.some((folder) => under(found, folder))) continue;
    out.add(found);
    if (out.size >= limit) break;
  }
  return [...out];
}

/**
 * The engine tree the desktop app ships as a resource (docs/architecture/local-mode.md › The release bundle): the
 * same files the server runs, read from the checked-in list (BUNDLE_LIST; tests/node/server-image.test.ts proves it
 * covers the server's load graph), plus the server's production
 * dependencies as a flat node_modules (no symlinks: Tauri copies resources file by file) and the workspace package
 * map for packaging/engine/boot.ts.
 */
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { exportsEntry, type WorkspaceMap } from '../../../packaging/engine/resolve.ts';
import { dependencyClosure, resolveFrom } from './closure.ts';

export const BUNDLE_LIST = 'scripts/native/engine/bundle-list.json';

/**
 * What code outside server/ imports from the repository root's node_modules: the shared contract (src/api) imports
 * zod. The image links the server's copy there (`ln -s ../server/node_modules/zod node_modules/zod`); the tree
 * places it there too.
 */
export const ROOT_IMPORTS = ['zod'];

export interface BundleList {
  /** What the deps stage copies before `pnpm install` (the workspace manifests and the lockfile). */
  readonly manifests: readonly string[];
  /** What the runtime stage copies from the build context (repo paths: files or folders). */
  readonly sources: readonly string[];
  /** The workspace packages the runtime stage links into node_modules/@cuckcode. */
  readonly workspacePackages: readonly string[];
}

/** Reads the bundle list from its JSON text, refusing a list that is not the three string arrays. */
export function parseBundleList(text: string): BundleList {
  const raw: unknown = JSON.parse(text);
  const strings = (value: unknown, name: string): readonly string[] => {
    if (!Array.isArray(value) || value.length === 0 || !value.every((item) => typeof item === 'string'))
      throw new Error(`${BUNDLE_LIST}: "${name}" must be a non-empty list of strings`);
    return value;
  };
  const record = (raw ?? {}) as Record<string, unknown>;
  return {
    manifests: strings(record['manifests'], 'manifests'),
    sources: strings(record['sources'], 'sources'),
    workspacePackages: strings(record['workspacePackages'], 'workspacePackages'),
  };
}

/** The bundle list of `repo`, every listed path checked to exist: a missing one fails the bundle step by name. */
export function loadBundleList(repo: string): BundleList {
  const list = parseBundleList(readFileSync(join(repo, BUNDLE_LIST), 'utf8'));
  const missing = [...list.manifests, ...list.sources].filter((path) => !existsSync(join(repo, path)));
  if (missing.length > 0) throw new Error(`${BUNDLE_LIST} lists files that do not exist: ${missing.join(', ')}`);
  return list;
}

/** What never belongs in the tree when there is no git list to go by (the repository's .gitignore, in short). */
const UNTRACKED_DIRS = new Set([
  'node_modules',
  'dist',
  'coverage',
  '.vite',
  'test-results',
  '__screenshots__',
  '.git',
]);
const UNTRACKED_FILES = /(^\.DS_Store$|^Thumbs\.db$|\.tsbuildinfo$|^\.env$|^\.env\.(?!example$))/;

/**
 * Every file under `paths` on disk, skipping what .gitignore keeps out of a checkout: for a source tree that is not
 * a git checkout (the macOS harness unpacks a tarball of the tracked files; a builder container sees a worktree whose
 * `.git` points outside the mount).
 */
export function filesOnDisk(repo: string, paths: readonly string[]): string[] {
  const found: string[] = [];
  const walk = (relativePath: string): void => {
    const full = join(repo, relativePath);
    if (!existsSync(full)) return;
    if (!statSync(full).isDirectory()) {
      found.push(relativePath);
      return;
    }
    for (const entry of readdirSync(full).sort()) {
      if (UNTRACKED_DIRS.has(entry)) continue;
      const child = relativePath === '' ? entry : `${relativePath}/${entry}`;
      if (!statSync(join(repo, child)).isDirectory() && UNTRACKED_FILES.test(entry)) continue;
      walk(child);
    }
  };
  for (const path of paths) walk(path.replace(/\/+$/, ''));
  return found;
}

/**
 * git's list of the files under `paths`, or null when `repo` is not itself the top of a readable checkout that
 * tracks them.
 */
function gitList(repo: string, paths: readonly string[]): string[] | null {
  try {
    const quiet: ExecFileSyncOptionsWithStringEncoding = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
    const top = execFileSync('git', ['-C', repo, 'rev-parse', '--show-toplevel'], quiet).trim();
    if (realpathSync(top) !== realpathSync(repo)) return null;
    const listed = execFileSync('git', ['-C', repo, 'ls-files', '-z', '--', ...paths], quiet);
    const files = listed.split('\0').filter((file) => file !== '');
    // A repository that tracks nothing there (a run folder given an empty `git init` for its tooling) is no list.
    return files.length > 0 ? files : null;
  } catch {
    return null;
  }
}

/**
 * The files under `paths` the tree holds, minus tests: git's own list in a checkout, otherwise the files on disk
 * without what .gitignore keeps out (filesOnDisk).
 */
export function trackedFiles(repo: string, paths: readonly string[]): string[] {
  return (gitList(repo, paths) ?? filesOnDisk(repo, paths))
    .filter((file) => !/\.test\.tsx?$/.test(file) && !file.includes('/__fixtures__/'))
    .filter((file) => existsSync(join(repo, file)));
}

export function copyFiles(repo: string, files: readonly string[], to: string): void {
  for (const file of files) {
    const target = join(to, file);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(repo, file), target);
  }
}

/** The workspace package map (packaging/engine/resolve.ts) from each package's manifest. */
export function workspaceMap(repo: string, packages: readonly string[]): WorkspaceMap {
  const map: Record<string, Record<string, string>> = {};
  for (const folder of packages) {
    const manifest = JSON.parse(readFileSync(join(repo, 'packages', folder, 'package.json'), 'utf8')) as {
      name?: string;
      exports?: unknown;
    };
    if (!manifest.name) throw new Error(`packages/${folder}/package.json has no name`);
    map[manifest.name] = exportsEntry(`packages/${folder}`, manifest.exports);
  }
  return map;
}

/**
 * The server's production dependencies, installed from the frozen lockfile in a scratch folder holding only the
 * manifests (as the image's deps stage does), hoisted and copied (no symlinks). A hoisted install also brings the
 * root package's (the web app's) dependencies, so only the server's dependency closure is copied into the tree, each
 * package at the place Node resolves it from (./closure.ts). Returns how many packages it copied.
 */
export function installDependencies(repo: string, manifests: readonly string[], scratch: string, tree: string): number {
  rmSync(scratch, { recursive: true, force: true });
  copyFiles(repo, manifests, scratch);
  execFileSync(
    'pnpm',
    [
      'install',
      '--frozen-lockfile',
      '--prod',
      '--filter',
      '@cuckcode/server',
      '--ignore-scripts',
      '--prefer-offline',
      '--config.node-linker=hoisted',
      '--config.package-import-method=copy',
      '--reporter=silent',
    ],
    { cwd: scratch, stdio: ['ignore', 'inherit', 'inherit'], shell: process.platform === 'win32' },
  );
  const folders = dependencyClosure(scratch, 'server', ROOT_IMPORTS);
  for (const folder of folders) {
    const from = join(scratch, folder);
    cpSync(from, join(tree, folder), {
      recursive: true,
      // A package's own nested node_modules holds other packages: those are in the closure on their own, or unused.
      filter: (source) => !relative(from, source).split(sep).includes('node_modules'),
    });
  }
  // The root imports must resolve from the tree's root, as the image's symlink makes them.
  for (const name of ROOT_IMPORTS) {
    const atRoot = join(tree, 'node_modules', name);
    const held = resolveFrom(scratch, 'server', name);
    if (!existsSync(atRoot) && held !== null) cpSync(join(tree, held), atRoot, { recursive: true });
    if (!existsSync(join(atRoot, 'package.json'))) throw new Error(`the tree has no ${name} at its root`);
  }
  rmSync(scratch, { recursive: true, force: true });
  return folders.length;
}

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

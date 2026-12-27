/**
 * The files of a project folder and their content identity (docs/architecture/knowledge-index.md › What is indexed).
 *
 *  - In a git checkout: `git ls-files -s -z` (mode, blob SHA, path) is the tree's Merkle leaves; untracked files that
 *    are not ignored (`git ls-files -o --exclude-standard -z`) and every path the dirty set names (`git status
 *    --porcelain=v2 -z`) are hashed from the working tree with `git hash-object --stdin-paths`, so an edited file is
 *    seen before it is committed. A tracked file deleted from the working tree is gone. `.gitattributes`' linguist
 *    marks come from one `git check-attr`.
 *  - Outside git: the import's walk (`planTree`: `.gitignore` and the default ignores, links never followed), each
 *    file hashed with SHA-256 (`sha256:<hex>`).
 *
 * A link is NEVER followed (it could point anywhere: `~/.ssh`, another project): a symlink, tracked (mode 120000) or
 * not, is listed with mode `120000` (skipped by the `symlink` rule) and never read or hashed, and anything below a
 * linked directory is not the project's. Every path is `lstat`ed, never `stat`ed. A file the app cannot read is
 * listed `unreadable` (sha `unreadable:<…>`, the `unreadable` rule), so one such file never fails the enumeration.
 *
 * `dirtyHash` is the checkout's uncommitted state as ./freshness.ts fingerprints it (git status plus each dirty
 * path's size and mtime; a folder: every file's), so a search sees an uncommitted edit as `stale`.
 *
 * Read-only: nothing here writes to the folder or to git.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, constants, lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { planTree } from '../../imports/stage.ts';

const run = promisify(execFile);
const MAX_BUFFER = 512 * 1024 * 1024;
/** Reading never writes: `git status` would otherwise refresh the checkout's index file (and take its lock). */
const GIT_ENV = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };

export interface EnumeratedFile {
  /** Root-relative POSIX. */
  readonly path: string;
  /** git blob SHA, or `sha256:<hex>`. */
  readonly sha: string;
  /** git mode (`100644`, `160000` …), or null outside git. */
  readonly mode: string | null;
  readonly size: number;
  readonly linguistVendored: boolean;
  readonly linguistGenerated: boolean;
  /** The app could not read it (permissions): listed under the `unreadable` rule, never read. */
  readonly unreadable?: boolean;
}

/** A symlink's mode in git; the enumeration gives every link it, tracked or not. */
export const SYMLINK_MODE = '120000';

export interface Enumeration {
  readonly root: 'git' | 'folder';
  readonly files: readonly EnumeratedFile[];
  /** HEAD's commit, or null (no commit yet, or not git). */
  readonly head: string | null;
  /** The uncommitted state's fingerprint (./freshness.ts › fingerprintOf; '' when clean). */
  readonly dirtyHash: string;
}

export async function git(dir: string, args: readonly string[], input?: string): Promise<string> {
  if (input === undefined) {
    const { stdout } = await run('git', ['-C', dir, ...args], {
      maxBuffer: MAX_BUFFER,
      encoding: 'utf8',
      env: GIT_ENV,
    });
    return stdout;
  }
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      ['-C', dir, ...args],
      { maxBuffer: MAX_BUFFER, encoding: 'utf8', env: GIT_ENV },
      (error, out) => {
        if (error === null) resolve(out);
        else reject(new Error(error.message, { cause: error }));
      },
    );
    child.stdin?.end(input);
  });
}

const split0 = (text: string): string[] => text.split('\0').filter((part) => part !== '');

/** Whether `dir` is the top of a git work tree (a folder inside someone else's checkout is not). */
export async function isGitRoot(dir: string): Promise<boolean> {
  try {
    const top = (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
    const [a, b] = await Promise.all([realOf(top), realOf(dir)]);
    return a === b;
  } catch {
    return false;
  }
}

async function realOf(dir: string): Promise<string> {
  const { realpath } = await import('node:fs/promises');
  return realpath(dir).catch(() => path.resolve(dir));
}

/** Paths named by `git status --porcelain=v2 -z` (changed, renamed, untracked, unmerged). */
export function dirtyPaths(porcelain: string): string[] {
  const parts = porcelain.split('\0');
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i] ?? '';
    if (entry === '') continue;
    const kind = entry[0];
    if (kind === '1') out.push(entry.split(' ').slice(8).join(' '));
    else if (kind === '2') {
      out.push(entry.split(' ').slice(9).join(' '));
      i += 1; // the original path follows
    } else if (kind === 'u') out.push(entry.split(' ').slice(10).join(' '));
    else if (kind === '?') out.push(entry.slice(2));
  }
  return out;
}

interface Seen {
  /** -1: absent (or not a regular file nor a link). */
  readonly size: number;
  readonly link: boolean;
  readonly readable: boolean;
}

/** Each path `lstat`ed (a link is never followed) and checked for reading. */
async function seenOf(dir: string, paths: readonly string[]): Promise<Map<string, Seen>> {
  const out = new Map<string, Seen>();
  const batch = 64;
  const absent: Seen = { size: -1, link: false, readable: false };
  for (let i = 0; i < paths.length; i += batch) {
    const slice = paths.slice(i, i + batch);
    const seen = await Promise.all(
      slice.map(async (rel): Promise<Seen> => {
        const full = path.join(dir, ...rel.split('/'));
        const info = await lstat(full).catch(() => null);
        if (info === null) return absent;
        if (info.isSymbolicLink()) return { size: info.size, link: true, readable: false };
        if (!info.isFile()) return absent;
        const readable = await access(full, constants.R_OK).then(
          () => true,
          () => false,
        );
        return { size: info.size, link: false, readable };
      }),
    );
    slice.forEach((rel, index) => out.set(rel, seen[index] ?? absent));
  }
  return out;
}

/** Whether `rel` lies below one of `links` (a linked directory: what is below it is not the project's). */
function belowLink(rel: string, links: ReadonlySet<string>): boolean {
  for (let at = rel.indexOf('/'); at > 0; at = rel.indexOf('/', at + 1)) {
    if (links.has(rel.slice(0, at))) return true;
  }
  return false;
}

const shaOr = (sha: string | undefined): string | null => (sha === undefined || sha === '' ? null : sha);

/**
 * `git hash-object` over `paths`, never failing the whole batch for one file (git aborts a batch on the first file it
 * cannot open): a failed batch is hashed again path by path, and a path that still fails maps to null.
 */
export async function hashPaths(dir: string, paths: readonly string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (paths.length === 0) return out;
  const batch = async (slice: readonly string[]) =>
    (await git(dir, ['hash-object', '--no-filters', '--stdin-paths'], `${slice.join('\n')}\n`)).trim().split('\n');
  try {
    const hashes = await batch(paths);
    paths.forEach((rel, index) => out.set(rel, shaOr(hashes[index])));
    return out;
  } catch {
    for (let i = 0; i < paths.length; i += 16) {
      const slice = paths.slice(i, i + 16);
      const one = await Promise.all(
        slice.map((rel) =>
          batch([rel]).then(
            (hashes) => shaOr(hashes[0]),
            () => null,
          ),
        ),
      );
      slice.forEach((rel, index) => out.set(rel, one[index] ?? null));
    }
    return out;
  }
}

async function linguist(
  dir: string,
  paths: readonly string[],
): Promise<{ vendored: Set<string>; generated: Set<string> }> {
  const vendored = new Set<string>();
  const generated = new Set<string>();
  if (paths.length === 0) return { vendored, generated };
  try {
    const out = split0(
      await git(
        dir,
        ['check-attr', '-z', '--stdin', 'linguist-vendored', 'linguist-generated'],
        `${paths.join('\0')}\0`,
      ),
    );
    // -z output: path NUL attribute NUL value NUL, repeated
    for (let i = 0; i + 2 < out.length; i += 3) {
      const [file, attribute, value] = [out[i] ?? '', out[i + 1] ?? '', out[i + 2] ?? ''];
      if (value !== 'set' && value !== 'true') continue;
      if (attribute === 'linguist-vendored') vendored.add(file);
      if (attribute === 'linguist-generated') generated.add(file);
    }
  } catch {
    // no attributes: every path unmarked
  }
  return { vendored, generated };
}

async function enumerateGit(dir: string, dataFolder: string | null): Promise<Enumeration> {
  const staged = split0(await git(dir, ['ls-files', '-s', '-z']));
  const byPath = new Map<string, { sha: string; mode: string; unreadable?: boolean }>();
  for (const entry of staged) {
    const tab = entry.indexOf('\t');
    if (tab < 0) continue;
    const [mode = '', sha = '', stage = '0'] = entry.slice(0, tab).split(' ');
    if (stage !== '0' && byPath.has(entry.slice(tab + 1))) continue; // an unmerged path: one entry is enough
    byPath.set(entry.slice(tab + 1), { sha, mode });
  }
  const untracked = split0(await git(dir, ['ls-files', '-o', '--exclude-standard', '-z']));
  const porcelain = await git(dir, ['status', '--porcelain=v2', '-z', '--untracked-files=all']);
  const dirty = dirtyPaths(porcelain);
  const head = await git(dir, ['rev-parse', '--verify', '-q', 'HEAD'])
    .then((out) => out.trim() || null)
    .catch(() => null);
  const seen = await seenOf(dir, [...new Set([...byPath.keys(), ...untracked])]);
  const sizeOf = (rel: string) => seen.get(rel)?.size ?? -1;
  // Every link in the working tree (tracked as 120000, a tracked file turned into a link, an untracked link): never
  // read, never hashed, and nothing below one is the project's.
  const links = new Set(
    [...seen].flatMap(([rel, info]) => (info.link || byPath.get(rel)?.mode === SYMLINK_MODE ? [rel] : [])),
  );
  for (const rel of untracked) if (seen.get(rel)?.link === true) byPath.set(rel, { sha: '', mode: SYMLINK_MODE });
  for (const rel of links) {
    const entry = byPath.get(rel);
    if (entry !== undefined && entry.mode !== SYMLINK_MODE) byPath.set(rel, { ...entry, mode: SYMLINK_MODE });
  }
  const rehash = [...new Set([...untracked, ...dirty])].filter(
    (rel) =>
      sizeOf(rel) >= 0 &&
      !links.has(rel) &&
      !belowLink(rel, links) &&
      byPath.get(rel)?.mode !== '160000' &&
      seen.get(rel)?.readable === true,
  );
  const hashes = await hashPaths(dir, rehash);
  for (const rel of rehash) {
    const sha = hashes.get(rel) ?? null;
    if (sha === null) byPath.set(rel, { sha: `unreadable:${String(sizeOf(rel))}`, mode: '100644', unreadable: true });
    else byPath.set(rel, { sha, mode: byPath.get(rel)?.mode ?? '100644' });
  }
  // a file the app cannot read (tracked or not): listed under its rule, never read
  for (const [rel, info] of seen) {
    if (info.size < 0 || info.link || info.readable || links.has(rel)) continue;
    const entry = byPath.get(rel);
    byPath.set(rel, {
      sha: `unreadable:${entry?.sha ?? String(info.size)}`,
      mode: entry?.mode ?? '100644',
      unreadable: true,
    });
  }
  const paths = [...byPath.keys()].filter(
    (rel) => !belowLink(rel, links) && (byPath.get(rel)?.mode === '160000' || links.has(rel) || sizeOf(rel) >= 0),
  );
  const marks = await linguist(dir, paths);
  const files = paths.sort().map((rel) => {
    const entry = byPath.get(rel) ?? { sha: '', mode: '100644' };
    const link = links.has(rel);
    return {
      path: rel,
      sha: link ? `symlink:${entry.sha}` : entry.sha,
      mode: entry.mode,
      size: link ? 0 : Math.max(0, sizeOf(rel)),
      linguistVendored: marks.vendored.has(rel),
      linguistGenerated: marks.generated.has(rel),
      ...(entry.unreadable === true ? { unreadable: true } : {}),
    };
  });
  return { root: 'git', files, head, dirtyHash: (await fingerprintOf(dir, 'git', { porcelain, dataFolder })).dirty };
}

async function enumerateFolder(dir: string, dataFolder: string | null): Promise<Enumeration> {
  const plan = await planTree(dir, { maxFiles: 10_000_000, maxBytes: Number.MAX_SAFE_INTEGER });
  const files: EnumeratedFile[] = [];
  for (const file of plan.files) {
    const full = path.join(dir, ...file.relative.split('/'));
    const info = await lstat(full).catch(() => null);
    if (info === null || info.isSymbolicLink() || !info.isFile()) continue; // the walk never follows a link
    const bytes = await readFile(full).catch(() => null);
    files.push({
      path: file.relative,
      sha:
        bytes === null
          ? `unreadable:${String(info.size)}`
          : `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
      mode: null,
      size: bytes?.length ?? info.size,
      linguistVendored: false,
      linguistGenerated: false,
      ...(bytes === null ? { unreadable: true } : {}),
    });
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { root: 'folder', files, head: null, dirtyHash: (await fingerprintOf(dir, 'folder', { dataFolder })).dirty };
}

/**
 * Whether the fingerprint leaves `rel` out: the app's own data folder churns on its own (scratch, notes) and is not
 * indexed, except its transferred plans.
 */
export function fingerprintIgnores(dataFolder: string | null): (rel: string) => boolean {
  const data = (dataFolder ?? '').replace(/\/+$/, '');
  if (data === '') return () => false;
  return (rel) => (rel === data || rel.startsWith(`${data}/`)) && !rel.startsWith(`${data}/knowledge/claude/plans/`);
}

/**
 * The checkout's uncommitted state as one hash ('' when clean): in git, each path `git status --porcelain=v2` names
 * (changed, staged, renamed, deleted, untracked) with its size and mtime (the status alone would miss a second edit
 * of an already-dirty file); outside git, every walked file's path, size and mtime. The app's data folder is left out
 * (`fingerprintIgnores`). Cheap enough to ask at a search (./freshness.ts memoizes it).
 */
export async function fingerprintOf(
  dir: string,
  kind: 'git' | 'folder',
  options: { readonly porcelain?: string; readonly dataFolder?: string | null } = {},
): Promise<{ readonly dirty: string }> {
  const ignored = fingerprintIgnores(options.dataFolder ?? null);
  const paths =
    kind === 'git'
      ? dirtyPaths(options.porcelain ?? (await git(dir, ['status', '--porcelain=v2', '-z', '--untracked-files=all'])))
      : (await planTree(dir, { maxFiles: 10_000_000, maxBytes: Number.MAX_SAFE_INTEGER })).files.map(
          (file) => file.relative,
        );
  const lines: string[] = [];
  for (const rel of [...new Set(paths)].filter((rel) => !ignored(rel)).sort()) {
    const info = await lstat(path.join(dir, ...rel.split('/'))).catch(() => null);
    lines.push(`${rel}\0${String(info?.size ?? -1)}\0${String(info?.mtimeMs ?? -1)}`);
  }
  return { dirty: lines.length === 0 ? '' : createHash('sha256').update(lines.join('\n')).digest('hex') };
}

/** The project folder's files and their identities. `dataFolder`: the app's data folder, root-relative. */
export async function enumerateProject(dir: string, dataFolder: string | null = null): Promise<Enumeration> {
  return (await isGitRoot(dir)) ? enumerateGit(dir, dataFolder) : enumerateFolder(dir, dataFolder);
}

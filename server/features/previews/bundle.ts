/**
 * Published builds on disk (A2c.3). A publish copies the project's build output (a folder in its tree) into a
 * versioned bundle beside the subject's projects, so its bytes count toward the same storage limit as the project's
 * own (A1.5 measures every file under the subject's folder):
 *
 *   <root>/org/<orgId>/.cc-builds/<pageId>/<version>/…        an organisation project's pages
 *   <root>/person/<personId>/.cc-builds/<pageId>/<version>/…  a person's
 *   <root>/server/.cc-builds/<pageId>/<version>/…              a server-wide project's (uncounted, as its project is)
 *   …/<pageId>/<version>.manifest.json                        each file's path, size and SHA-256 (compare uses it)
 *
 * The copy is made from what the walk saw: regular files only (a symlink is skipped, never followed), bounded in
 * count and bytes, and nothing under the reserved `__cc/` path. A version, once written, is never changed: rollback
 * only changes which version a new visit gets.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { forbidden, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { ProjectPlace } from '../storage/root.ts';
import { RESERVED_PREFIX } from './shim.ts';
import type { BuildFile } from './works-check.ts';

export const MAX_BUILD_FILES = 10_000;
export const MAX_BUILD_BYTES = 1024 * 1024 * 1024;
const BUILDS = '.cc-builds';

export interface ManifestEntry {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

export interface WalkedBuild {
  readonly dir: string;
  readonly files: readonly BuildFile[];
  readonly bytes: number;
}

/** Every regular file under `dir` (bundle-relative `/` paths), symlinks skipped; refused past the bounds. */
export async function walkBuild(
  dir: string,
  /** The project's own data folder (plans, knowledge, scratch), never published (2026-11-26: it was). */
  dataFolder?: string,
): Promise<WalkedBuild> {
  const files: BuildFile[] = [];
  let bytes = 0;
  const queue: string[] = [''];
  while (queue.length > 0) {
    const rel = queue.pop() ?? '';
    const entries = await readdir(path.join(dir, rel), { withFileTypes: true });
    for (const entry of entries) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        if (rel === '' && entry.name === dataFolder) continue;
        queue.push(child);
      } else if (entry.isFile()) {
        if (child.startsWith(RESERVED_PREFIX)) throw validation(`The build may not contain "${RESERVED_PREFIX}".`);
        const size = (await lstat(path.join(dir, child))).size;
        files.push({ path: child, size });
        bytes += size;
        if (files.length > MAX_BUILD_FILES) throw validation(`A build holds at most ${String(MAX_BUILD_FILES)} files.`);
        if (bytes > MAX_BUILD_BYTES) throw validation(`A build holds at most ${String(MAX_BUILD_BYTES)} bytes.`);
      }
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { dir, files, bytes };
}

/**
 * The folder a project's pages live in: one for the app, `<root>/.cc-builds` (L.14; before it, one per organisation
 * or person, `<root>/org/<id>/.cc-builds`, which the one-time move of ../project-folders/move.ts brings here).
 */
export function buildsRoot(root: string, _place: ProjectPlace): string {
  return path.join(root, BUILDS);
}

/** The builds folder's name (under the root now; under each `org/<id>`, `person/<id>` and `server` before L.14). */
export const BUILDS_FOLDER = BUILDS;

export function pageDir(root: string, place: ProjectPlace, pageId: string): string {
  if (!isUuid(pageId)) throw forbidden('Not a page.');
  return path.join(buildsRoot(root, place), pageId);
}

export function versionDir(root: string, place: ProjectPlace, pageId: string, version: number): string {
  if (!Number.isSafeInteger(version) || version < 1) throw forbidden('Not a version.');
  return path.join(pageDir(root, place, pageId), String(version));
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Copies the walked build into its version folder and writes its manifest; removes a half-written copy on failure. */
export async function writeVersion(
  build: WalkedBuild,
  root: string,
  place: ProjectPlace,
  pageId: string,
  version: number,
): Promise<readonly ManifestEntry[]> {
  const target = versionDir(root, place, pageId, version);
  await mkdir(target, { recursive: true, mode: 0o700 });
  try {
    const manifest: ManifestEntry[] = [];
    for (const file of build.files) {
      const from = path.join(build.dir, file.path);
      // Re-checked at copy time: a file replaced by a symlink since the walk is refused, not followed.
      if (!(await lstat(from)).isFile()) throw forbidden(`${file.path} changed during the publish.`);
      const to = path.join(target, file.path);
      await mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
      await copyFile(from, to);
      manifest.push({ path: file.path, size: file.size, sha256: await sha256Of(to) });
    }
    await writeFile(`${target}.manifest.json`, JSON.stringify(manifest));
    return manifest;
  } catch (error) {
    await rm(target, { recursive: true, force: true });
    throw error;
  }
}

export async function readManifest(
  root: string,
  place: ProjectPlace,
  pageId: string,
  version: number,
): Promise<readonly ManifestEntry[]> {
  return JSON.parse(
    await readFile(`${versionDir(root, place, pageId, version)}.manifest.json`, 'utf8'),
  ) as ManifestEntry[];
}

export interface Comparison {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
  readonly unchanged: number;
}

export function compareManifests(from: readonly ManifestEntry[], to: readonly ManifestEntry[]): Comparison {
  const before = new Map(from.map((entry) => [entry.path, entry.sha256]));
  const after = new Map(to.map((entry) => [entry.path, entry.sha256]));
  const added = [...after.keys()].filter((file) => !before.has(file));
  const removed = [...before.keys()].filter((file) => !after.has(file));
  const changed = [...after.entries()].filter(([file, hash]) => before.has(file) && before.get(file) !== hash);
  return {
    added,
    removed,
    changed: changed.map(([file]) => file),
    unchanged: after.size - added.length - changed.length,
  };
}

/**
 * The real path of a request's file inside a version folder, or null: `rest` is the URL path after the capability
 * (already split on `/`), each segment percent-decoded; `..`, empty segments inside, NUL and `\` are refused, and the
 * real path must stay inside the version folder (no symlink was copied, but the check does not trust that).
 */
export async function servedFile(dir: string, rest: string): Promise<string | null> {
  const segments = rest.split('/');
  const decoded: string[] = [];
  for (const [index, segment] of segments.entries()) {
    let value: string;
    try {
      value = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (value === '' && index === segments.length - 1) {
      decoded.push('index.html');
      continue;
    }
    if (
      value === '' ||
      value === '.' ||
      value === '..' ||
      value.includes('\0') ||
      value.includes('\\') ||
      value.includes('/')
    ) {
      return null;
    }
    decoded.push(value);
  }
  const base = await realpath(dir).catch(() => null);
  if (base === null) return null;
  const real = await realpath(path.join(base, ...decoded)).catch(() => null);
  if (!real?.startsWith(base + path.sep)) return null;
  const info = await lstat(real);
  return info.isFile() ? real : null;
}

/**
 * What a request path stands for, read as a static host reads it (2026-11-29: a site's links are written for one), over
 * `serve` (a path to its file, or null: every lookup goes through it, so its guards hold for all three):
 *  - `file`: the path's own file;
 *  - `folder`: a folder asked for without its trailing slash whose `index.html` exists (answered with a RELATIVE
 *    redirect to `<last segment>/`, so the page's relative paths resolve inside the folder: `./approach`);
 *  - `file` again for a clean URL: `contact` with no extension serves `contact.html`;
 *  - `missing`.
 * The files preview (./files-preview.ts `filesPreviewTarget`) and a published page (./module.ts) both read paths so.
 */
export type StaticTarget =
  { readonly kind: 'file'; readonly file: string } | { readonly kind: 'folder' } | { readonly kind: 'missing' };

export async function staticTarget(
  rest: string,
  serve: (rest: string) => Promise<string | null>,
): Promise<StaticTarget> {
  const file = await serve(rest);
  if (file !== null) return { kind: 'file', file };
  if (rest === '' || rest.endsWith('/')) return { kind: 'missing' };
  if ((await serve(`${rest}/index.html`)) !== null) return { kind: 'folder' };
  if (!rest.slice(rest.lastIndexOf('/') + 1).includes('.')) {
    const page = await serve(`${rest}.html`);
    if (page !== null) return { kind: 'file', file: page };
  }
  return { kind: 'missing' };
}

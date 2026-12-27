/**
 * Raster icons: the brand icon SVG (generated from the colors or `assets.iconSvg`) is rasterized by
 * `tauri icon` (resvg) into src-tauri/icons/ for the bundler and into public/brand/ for the web build.
 * Rasterizing takes seconds and rewrites binaries, so it only runs when the source hash changes; the hash
 * covers the SVG and the output contract below, so changing either regenerates.
 *
 * brand/.icon-source.sha256 records the source hash on its first line, then one `<sha256>  <path>` line per
 * output file (sha256sum format). `--check` compares both: a hand-edited, replaced, deleted or extra icon is
 * drift, like any other generated file, and the next sync repairs it.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BrandConfig } from '../../brand/types.ts';
import { iconSvg, PUBLIC_BRAND_DIR, PUBLIC_ICONS } from '../../tools/vite-plugin-brand/assets.ts';
import { brandAssetsDir } from '../../tools/vite-plugin-brand/load-brand.ts';
import { TAURI_BUNDLE_ICONS } from './brand-outputs.ts';
import { REPO_ROOT, toPosix } from './paths.ts';

export const TAURI_ICON_DIR = 'src-tauri/icons';
export const WEB_ICON_DIR = `public/${PUBLIC_BRAND_DIR}`;
export const ICON_HASH_FILE = 'brand/.icon-source.sha256';
/** `tauri icon` also writes mobile sets; mobile is a later milestone, so they are removed (not committed). */
const MOBILE_DIRS = ['android', 'ios'] as const;
const ICON_DIRS = [TAURI_ICON_DIR, WEB_ICON_DIR] as const;

/** Everything about the outputs that should force a re-rasterize when it changes. */
const ICON_CONTRACT = {
  tauri: { dir: TAURI_ICON_DIR, bundle: TAURI_BUNDLE_ICONS, removed: MOBILE_DIRS },
  web: { dir: WEB_ICON_DIR, icons: PUBLIC_ICONS.map(({ file, size }) => ({ file, size })) },
};

/** Files that must exist even if the record were lost (the bundler and the web build reference them). */
export const EXPECTED_ICON_FILES: readonly string[] = [
  ...TAURI_BUNDLE_ICONS.map((icon) => `src-tauri/${icon}`),
  ...PUBLIC_ICONS.map((icon) => `${WEB_ICON_DIR}/${icon.file}`),
];

/** The icon SVG for a brand; overrides are read relative to the brand's assets/ directory (brandAssetsDir). */
export function brandIconSvg(brand: BrandConfig, brandFile: string): string {
  const assetsDir = brandAssetsDir(brandFile);
  return iconSvg(brand, (relative) => readFileSync(path.join(assetsDir, relative), 'utf8'));
}

export function iconSourceHash(svg: string): string {
  return createHash('sha256').update(svg).update('\n').update(JSON.stringify(ICON_CONTRACT)).digest('hex');
}

const sha256File = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');

/** Every file under the generated icon directories, repo-relative posix paths, sorted. */
function listIconOutputs(root: string): string[] {
  return ICON_DIRS.flatMap((dir) => {
    const absolute = path.join(root, dir);
    if (!existsSync(absolute)) return [];
    return readdirSync(absolute, { withFileTypes: true, recursive: true })
      .filter((entry) => entry.isFile())
      .map((entry) => toPosix(path.relative(root, path.join(entry.parentPath, entry.name))));
  }).sort();
}

export interface IconRecord {
  readonly source: string | undefined;
  /** Repo-relative path → sha256 of the file as generated. */
  readonly outputs: ReadonlyMap<string, string>;
}

export function parseIconRecord(text: string | undefined): IconRecord {
  const outputs = new Map<string, string>();
  if (text === undefined) return { source: undefined, outputs };
  const [first, ...rest] = text.split(/\r?\n/).map((line) => line.trim());
  for (const line of rest) {
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) outputs.set(match[2], match[1]);
  }
  return { source: first === '' ? undefined : first, outputs };
}

export function serializeIconRecord(source: string, outputs: ReadonlyMap<string, string>): string {
  const lines = [...outputs].sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, hash]) => `${hash}  ${file}`);
  return `${[source, ...lines].join('\n')}\n`;
}

export interface IconState {
  readonly hash: string;
  readonly upToDate: boolean;
  /** Why the icons are stale, one entry per problem (paths for missing/changed/unexpected files). */
  readonly issues: readonly string[];
}

export function iconState(root: string, svg: string): IconState {
  const hash = iconSourceHash(svg);
  let text: string | undefined;
  try {
    text = readFileSync(path.join(root, ICON_HASH_FILE), 'utf8');
  } catch {
    text = undefined;
  }
  const record = parseIconRecord(text);
  const issues: string[] = [];
  if (record.source !== hash) issues.push(`icon source changed (${ICON_HASH_FILE} does not match)`);
  if (record.outputs.size === 0) issues.push(`no output hashes recorded in ${ICON_HASH_FILE}`);

  const expected = new Set([...EXPECTED_ICON_FILES, ...record.outputs.keys()]);
  const onDisk = new Set(listIconOutputs(root));
  const missing = [...expected].filter((file) => !onDisk.has(file)).sort();
  const changed = [...record.outputs].filter(
    ([file, sha]) => onDisk.has(file) && sha256File(path.join(root, file)) !== sha,
  );
  const unexpected = record.outputs.size === 0 ? [] : [...onDisk].filter((file) => !record.outputs.has(file));
  if (missing.length > 0) issues.push(`missing ${missing.join(', ')}`);
  if (changed.length > 0) issues.push(`changed ${changed.map(([file]) => file).join(', ')}`);
  if (unexpected.length > 0) issues.push(`unexpected ${unexpected.join(', ')}`);
  return { hash, upToDate: issues.length === 0, issues };
}

/** Runs the Tauri CLI (pinned devDependency). */
export type TauriRunner = (args: readonly string[]) => void;

/**
 * The CLI's own entry runs under this Node: no `pnpm`/`.cmd` shim, which Windows cannot spawn without a
 * shell (libuv only searches .com/.exe, and Node refuses .cmd/.bat without `shell`).
 */
export const runTauriCli: TauriRunner = (args) => {
  const cli = createRequire(import.meta.url).resolve('@tauri-apps/cli/tauri.js');
  // Output is captured (it lists ~70 files per run) and only shown when the CLI fails.
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`tauri ${args.join(' ')} exited with ${String(result.status)}:\n${result.stdout}${result.stderr}`);
  }
};

/** Rasterizes every icon into `root` and records the source hash and the hash of every output. */
export function generateIcons(root: string, svg: string, run: TauriRunner = runTauriCli): void {
  const work = mkdtempSync(path.join(tmpdir(), 'brand-icons-'));
  try {
    const source = path.join(work, 'icon.svg');
    writeFileSync(source, svg);

    // Both directories are wholly generated (manifest `dirs`): start empty so they hold exactly the outputs.
    const tauriDir = path.join(root, TAURI_ICON_DIR);
    rmSync(tauriDir, { recursive: true, force: true });
    run(['icon', source, '-o', tauriDir]);
    for (const dir of MOBILE_DIRS) rmSync(path.join(tauriDir, dir), { recursive: true, force: true });

    // `-p` writes only `<n>x<n>.png`; the web contract (shared with the Vite plugin) wants its own names.
    const rasterDir = path.join(work, 'png');
    run(['icon', source, '-o', rasterDir, '-p', [...new Set(PUBLIC_ICONS.map((i) => i.size))].join(',')]);
    const webDir = path.join(root, WEB_ICON_DIR);
    rmSync(webDir, { recursive: true, force: true });
    mkdirSync(webDir, { recursive: true });
    for (const icon of PUBLIC_ICONS) {
      copyFileSync(path.join(rasterDir, `${String(icon.size)}x${String(icon.size)}.png`), path.join(webDir, icon.file));
    }

    const outputs = new Map(listIconOutputs(root).map((file) => [file, sha256File(path.join(root, file))]));
    const hashFile = path.join(root, ICON_HASH_FILE);
    mkdirSync(path.dirname(hashFile), { recursive: true });
    writeFileSync(hashFile, serializeIconRecord(iconSourceHash(svg), outputs));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

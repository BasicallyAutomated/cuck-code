/**
 * check-thread-boundaries — proves the build keeps heavy/parsing code off the UI thread and native/dev code
 * out of the web build. Run after `pnpm build:e2e` (and `pnpm build:web` when present).
 *
 * 1. Main-thread graph (dist/e2e): starting from every entry in the Vite manifest (index.html and any other
 *    `isEntry` input), follow static `imports` AND `dynamicImports` (lazy routes still run on the main
 *    thread), read each chunk's sourcemap `sources`, and fail if any comes from a banned package:
 *    unified, remark-*, rehype-*, mdast-*, micromark*, hast-util-* (except hast-util-to-jsx-runtime and
 *    the two runtime deps it imports), katex, lowlight, highlight.js, zod, vfile*. Worker bundles are separate
 *    assets that are never reachable through `imports`, so they never count.
 * 2. Web build (dist/web, when it exists): no file may contain `@tauri-apps` or `__TAURI_INTERNALS__`
 *    (for sourcemaps: in `sources`/`names`, i.e. bundled modules, not comments kept in `sourcesContent`).
 *    The third-party notices are text, not code: `/licenses.txt` and the lazy chunk that holds the same text for
 *    Settings › About name `@tauri-apps/api` among the packages, so a file that is the notices (exactly, or that
 *    text wrapped in a module at most 10% larger with no other marker) is exempt from this check.
 * 3. Dev surfaces (dist/web): production must not ship the gallery, the `?mock=` scenario switch or the dev probes.
 *    Markers — see DEV_SURFACE_* below. Minification renames functions in the .js, so identifier markers are
 *    matched against sourcemap `names` (the original name of every renamed identifier that survived
 *    tree-shaking) and the raw .js; module markers are matched against sourcemap `sources`. `sourcesContent`
 *    is ignored on purpose: it keeps the dead `if (__DEV_SURFACES__)` branches of shipped modules verbatim.
 *
 * Usage: node scripts/check-thread-boundaries.ts [--e2e-dir dist/e2e] [--web-dir dist/web]
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isNoticesText, readNotices } from './lib/notices.ts';
import { REPO_ROOT } from './lib/paths.ts';

/** Packages that must only run in workers (src/workers/**, src/api/worker/**). */
const BANNED_MAIN_THREAD = [
  /^unified$/,
  /^remark-/,
  /^rehype-/,
  /^mdast-/,
  /^micromark/,
  /^hast-util-/,
  /^katex$/,
  /^lowlight$/,
  /^highlight\.js$/,
  /^zod$/,
  /^vfile/,
] as const;

/**
 * The main-thread markdown adapter (hast → React) is allowed, with the runtime imports of its lib/index.js
 * that match the banned patterns. A test re-reads that file so an upgrade adding another one is noticed.
 */
export const MAIN_THREAD_ALLOWED: ReadonlySet<string> = new Set([
  'hast-util-to-jsx-runtime',
  'hast-util-whitespace',
  'vfile-message',
]);

/**
 * Identifiers that exist only in dev-surface code, all gated by `__DEV_SURFACES__`: the `?mock=` scenario
 * parser and the dev probes (render counters, `window.__app`, CSP log). The probes module itself is always
 * imported (its exports fold to no-ops), so its path cannot be a marker; the dev-only function names can.
 * A test checks every name is still declared under src/, so a rename cannot silently disable the check.
 */
export const DEV_SURFACE_IDENTIFIERS: readonly string[] = [
  'parseMockScenario',
  'installDevProbes',
  'useRenderProbeDev',
  // The design tuning panel (/__gallery?tune) and the brand math it runs in the browser.
  'GalleryTuner',
  'tunedBrand',
  // The pseudo-locale (`?pseudo`, src/copy/pseudo.ts).
  'pseudoCatalog',
];
/**
 * Source paths (repo-relative prefixes) whose mere presence in a production chunk means a dev surface shipped:
 * the gallery (with its tuning panel) and its sample copy, and the build-time brand modules only that panel runs
 * in a browser.
 */
export const DEV_SURFACE_MODULES: readonly string[] = [
  'src/features/dev-gallery/',
  'tools/vite-plugin-brand/',
  // The gallery's sample copy: vite.config.ts stubs it out of production builds.
  'src/copy/en/gallery.ts',
];
/** Native-only code: must never reach the web build. */
export const NATIVE_MARKERS: readonly string[] = ['@tauri-apps', '__TAURI_INTERNALS__'];

/** Package name from a path containing `node_modules/` (last occurrence wins: pnpm nests the real path). */
export function packageOf(source: string): string | undefined {
  const normalized = source.replaceAll('\\', '/');
  const index = normalized.lastIndexOf('node_modules/');
  if (index === -1) return undefined;
  const [first, second] = normalized.slice(index + 'node_modules/'.length).split('/');
  if (first === undefined || first === '') return undefined;
  return first.startsWith('@') && second !== undefined ? `${first}/${second}` : first;
}

export const isBannedOnMainThread = (pkg: string): boolean =>
  !MAIN_THREAD_ALLOWED.has(pkg) && BANNED_MAIN_THREAD.some((pattern) => pattern.test(pkg));

interface ManifestChunk {
  readonly file: string;
  readonly isEntry?: boolean;
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
}

interface SourceMap {
  readonly sources?: readonly string[];
  readonly names?: readonly string[];
}

export interface Violation {
  readonly check: 'main-thread' | 'native-in-web' | 'dev-surface';
  readonly file: string;
  readonly detail: string;
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Chunk files reachable from the entries via static and dynamic imports (manifest keys → output files). */
export function reachableChunks(manifest: Readonly<Record<string, ManifestChunk>>): string[] {
  const entries = Object.keys(manifest).filter((key) => key === 'index.html' || manifest[key]?.isEntry === true);
  const seen = new Set<string>();
  const stack = [...entries];
  while (stack.length > 0) {
    const key = stack.pop();
    if (key === undefined || seen.has(key)) continue;
    seen.add(key);
    const chunk = manifest[key];
    if (!chunk) continue;
    stack.push(...(chunk.imports ?? []), ...(chunk.dynamicImports ?? []));
  }
  return [...seen].flatMap((key) => {
    const file = manifest[key]?.file;
    return file !== undefined && /\.m?js$/.test(file) ? [file] : [];
  });
}

/** Rolldown's runtime-helper chunk (module interop helpers): emitted without a sourcemap. */
const RUNTIME_CHUNK = /(?:^|\/)rolldown-runtime-[\w-]+\.js$/;
/** The helpers are a few hundred bytes; anything bigger means real code landed there unmapped. */
const RUNTIME_CHUNK_MAX_BYTES = 8 * 1024;

/** Check 1: banned packages in the main-thread graph of `distDir` (needs `.vite/manifest.json` + sourcemaps). */
export function checkMainThread(distDir: string): Violation[] {
  const manifestPath = path.join(distDir, '.vite', 'manifest.json');
  if (!existsSync(manifestPath)) {
    return [{ check: 'main-thread', file: manifestPath, detail: 'Vite manifest missing — run `pnpm build:e2e` first' }];
  }
  const manifest = readJson(manifestPath) as Record<string, ManifestChunk>;
  const violations: Violation[] = [];
  for (const file of reachableChunks(manifest)) {
    const mapPath = path.join(distDir, `${file}.map`);
    if (!existsSync(mapPath)) {
      // Rolldown's generated runtime helpers have no sources, hence no map; they cannot contain a package,
      // but scan them anyway so the exemption can never hide one.
      if (RUNTIME_CHUNK.test(file)) {
        const code = readFileSync(path.join(distDir, file), 'utf8');
        if (code.length > RUNTIME_CHUNK_MAX_BYTES) {
          violations.push({
            check: 'main-thread',
            file,
            detail: 'runtime helper chunk is unexpectedly large (no map to inspect)',
          });
        }
        continue;
      }
      violations.push({ check: 'main-thread', file, detail: 'sourcemap missing (build.sourcemap must stay on)' });
      continue;
    }
    const banned = new Set<string>();
    for (const source of (readJson(mapPath) as SourceMap).sources ?? []) {
      const pkg = packageOf(source);
      if (pkg !== undefined && isBannedOnMainThread(pkg)) banned.add(pkg);
    }
    for (const pkg of [...banned].sort()) {
      violations.push({
        check: 'main-thread',
        file,
        detail: `${pkg} is bundled into main-thread code (it belongs in a worker)`,
      });
    }
  }
  return violations;
}

function walkFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/**
 * Checks 2 and 3 over a production web build: its files, and the hidden source maps the build moved out of it
 * (`<webDir>-meta`, vite.config.ts productionOutput), which name every bundled module and identifier the minified
 * code no longer shows. Files from the meta folder are reported as `../<webDir>-meta/…`.
 */
export function checkWebBuild(
  webDir: string,
  metaDir = `${webDir}-meta`,
  notices: string | undefined = readNotices(),
): Violation[] {
  const violations: Violation[] = [];
  const files = [
    ...walkFiles(webDir),
    ...(existsSync(metaDir) ? walkFiles(metaDir).filter((file) => file.endsWith('.map')) : []),
  ];
  for (const absolute of files) {
    const file = path.relative(webDir, absolute);
    const text = readFileSync(absolute, 'utf8');
    let map: SourceMap | undefined;
    if (file.endsWith('.map')) {
      try {
        map = JSON.parse(text) as SourceMap;
      } catch {
        map = undefined;
      }
    }
    // For sourcemaps only `sources`/`names` count: a comment mentioning a marker in a shipped module's
    // sourcesContent is not shipped code, while a bundled @tauri-apps module shows up in `sources`.
    const haystack = map ? JSON.stringify({ sources: map.sources ?? [], names: map.names ?? [] }) : text;
    for (const marker of NATIVE_MARKERS) {
      if (haystack.includes(marker) && !(map === undefined && isNoticesText(text, notices, marker))) {
        violations.push({ check: 'native-in-web', file, detail: `contains "${marker}"` });
      }
    }
    if (map) {
      for (const name of DEV_SURFACE_IDENTIFIERS) {
        if (map.names?.includes(name))
          violations.push({ check: 'dev-surface', file, detail: `ships dev-only ${name}()` });
      }
      for (const source of map.sources ?? []) {
        const normalized = source.replaceAll('\\', '/');
        if (DEV_SURFACE_MODULES.some((prefix) => normalized.includes(prefix))) {
          violations.push({ check: 'dev-surface', file, detail: `bundles dev-only module ${normalized}` });
        }
      }
    } else if (/\.m?js$/.test(file)) {
      for (const name of DEV_SURFACE_IDENTIFIERS) {
        if (text.includes(name)) violations.push({ check: 'dev-surface', file, detail: `ships dev-only ${name}()` });
      }
    }
  }
  return violations;
}

function main(): void {
  const { values } = parseArgs({
    options: { 'e2e-dir': { type: 'string', default: 'dist/e2e' }, 'web-dir': { type: 'string', default: 'dist/web' } },
    strict: true,
  });
  const e2eDir = path.resolve(REPO_ROOT, values['e2e-dir']);
  const webDir = path.resolve(REPO_ROOT, values['web-dir']);
  const violations = checkMainThread(e2eDir);
  const checkedWeb = existsSync(webDir);
  if (checkedWeb) violations.push(...checkWebBuild(webDir));

  if (violations.length > 0) {
    console.error(`check-thread-boundaries: ${String(violations.length)} violation(s):`);
    for (const v of violations) console.error(`  [${v.check}] ${v.file}: ${v.detail}`);
    process.exit(1);
  }
  console.log(
    `check-thread-boundaries: main-thread graph of ${path.relative(REPO_ROOT, e2eDir)} is clean` +
      (checkedWeb
        ? `; ${path.relative(REPO_ROOT, webDir)} has no native or dev-surface code.`
        : ` (${values['web-dir']} not built; skipped).`),
  );
}

if (import.meta.main) main();

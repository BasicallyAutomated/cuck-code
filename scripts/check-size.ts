/**
 * check-size — per-chunk size budgets for the production web build, so performance stays enforced.
 * Run after `pnpm exec vite build --mode web` (`pnpm check:bundles` does both).
 *
 * Reads the Vite manifest (moved to dist/web-meta/.vite by vite.config.ts) and every .js/.css file in
 * dist/web/assets, groups them into budgeted chunks and compares each chunk's gzip size with
 * config/budgets.ts:
 *  - `entry`: the main-thread entry chunk (index.html's script) and every chunk it imports statically (the bundler
 *    may hoist part of the entry into a chunk it shares with lazy routes) — everything before first paint;
 *  - each lazy chunk by its source path (`src/features/<id>/route.tsx`, the settings dialog, …), measured as what
 *    loading it downloads: its own chunk plus every chunk it imports statically that is not loaded already (the
 *    entry's, and those every importer of it has loaded: the chat route's for the chat canvas panel). So a route's
 *    size does not change when code moves between its chunk and a shared one: removing a tab merges the chunks it
 *    shared with a remaining route into that route's chunk, and the route's row stays the same (or shrinks a little:
 *    one file compresses better than two). It still grows with any code the route loads, shared or not. A lazy chunk
 *    with no budget of its own gets `lazyDefault` (a new feature passes until it grows);
 *  - `shared`: every other main-thread script together (chunks shared by lazy routes, the theme boot script);
 *  - `deferred`: the shared chunks no route loads, only lazy chunks deeper down share them (the code editor's
 *    CodeMirror core, which its engines and grammars share): never part of opening a tab, and already counted in
 *    the loads of the lazy chunks that use them;
 *  - `css`: all stylesheets together;
 *  - `worker:<name>`: what starting a worker downloads: its file (`<name>.worker-<hash>.js`) and the chunks it
 *    imports statically; `worker:<name>:lazy`: the chunks it loads on demand (api.worker's feature fragments,
 *    src/api/worker/fragments.ts), together. Web workers are ES modules whose chunks are named
 *    `worker-chunk-<name>-<hash>.js` (vite.config.ts); which worker loads one is read from the files' imports;
 *  - `unreachable:<source>`: a lazy chunk nothing imports — its only `import()` was in code the build dropped (a
 *    switched-off capability, config/capabilities.ts). Rolldown still emits it, but no page can request it, so it
 *    is listed for information and never budgeted.
 * Sizes are gzip at zlib's default level (what most servers send), in kB = 1000 bytes like Vite's report;
 * brotli is printed for information only.
 *
 * Growth guard: besides the budgets (which keep headroom), the entry and every worker row may not grow by more than
 * GROWTH_LIMIT over the last recorded build (config/size-baseline.json, written by `--record`). Over it, the report
 * names the row, its files and the modules that grew (from the source maps, scripts/lib/bundle-modules.ts), so the
 * cause of a +2 kB is in the failure, not in a bisect. Intended growth: `--record`, and say why in the commit.
 *
 * Usage: node scripts/check-size.ts [--web-dir dist/web] [--meta-dir dist/web-meta] [--record]
 *        node scripts/check-size.ts --modules <row>    a row's biggest modules (raw, minified)
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { SIZE_BUDGETS, type SizeBudgets } from '../config/budgets.ts';
import { mergeModuleBytes, moduleBytes, moduleChanges, type ModuleBytes } from './lib/bundle-modules.ts';
import { REPO_ROOT } from './lib/paths.ts';

export type ChunkKind = 'entry' | 'lazy' | 'shared' | 'css' | 'worker' | 'unreachable';

interface ManifestChunk {
  readonly file: string;
  readonly src?: string;
  readonly isEntry?: boolean;
  readonly isDynamicEntry?: boolean;
  /** Manifest keys of the chunks it imports statically. */
  readonly imports?: readonly string[];
  /** Manifest keys of the chunks it imports with `import()`. */
  readonly dynamicImports?: readonly string[];
}

/** The chunks loaded with `id` before it runs: it and its static imports, transitively (manifest keys). */
function staticClosure(manifest: Manifest, id: string): Set<string> {
  const seen = new Set<string>();
  const visit = (key: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    for (const next of manifest[key]?.imports ?? []) visit(next);
  };
  visit(id);
  return seen;
}

export type Manifest = Readonly<Record<string, ManifestChunk>>;

/**
 * The chunks a lazy chunk `id` downloads when it loads: its static closure minus what is certainly loaded already
 * (manifest keys). Already loaded: the entry's closure, and what EVERY chunk that `import()`s it has loaded (its
 * closure, and what was loaded before it, recursively): the chat canvas panel is only ever imported from the chat
 * route's chunks, so the chat route's closure is not counted again for it. A cycle of dynamic imports counts as the
 * entry only (the conservative side: more is counted, never less).
 */
export function loadsWith(manifest: Manifest, id: string, entry = 'index.html'): Set<string> {
  const beforePaint = staticClosure(manifest, entry);
  const importers = new Map<string, string[]>();
  for (const [key, chunk] of Object.entries(manifest)) {
    for (const target of chunk.dynamicImports ?? []) importers.set(target, [...(importers.get(target) ?? []), key]);
  }
  const memo = new Map<string, ReadonlySet<string>>();
  const loadedBefore = (key: string, visiting: ReadonlySet<string>): ReadonlySet<string> => {
    const known = memo.get(key);
    if (known !== undefined) return known;
    if (visiting.has(key)) return beforePaint;
    let common: Set<string> | undefined;
    for (const importer of importers.get(key) ?? []) {
      const loaded = new Set([
        ...staticClosure(manifest, importer),
        ...(beforePaint.has(importer) ? [] : loadedBefore(importer, new Set([...visiting, key]))),
      ]);
      common = common === undefined ? loaded : new Set([...common].filter((chunk) => loaded.has(chunk)));
    }
    const result = new Set([...beforePaint, ...(common ?? [])]);
    if (visiting.size === 0) memo.set(key, result);
    return result;
  };
  const loaded = loadedBefore(id, new Set());
  return new Set([...staticClosure(manifest, id)].filter((key) => !loaded.has(key)));
}

/** One budgeted unit: a key from config/budgets.ts and the output files it covers. */
export interface ChunkGroup {
  readonly key: string;
  readonly kind: ChunkKind;
  readonly files: readonly string[];
}

export interface MeasuredChunk extends ChunkGroup {
  readonly raw: number;
  readonly gzip: number;
  readonly brotli: number;
}

export interface BudgetRow extends MeasuredChunk {
  /** Gzip budget in bytes; undefined when the chunk has none (a failure). */
  readonly budget: number | undefined;
  readonly fromDefault: boolean;
  readonly over: boolean;
}

export interface SizeReport {
  readonly rows: readonly BudgetRow[];
  readonly failures: readonly BudgetRow[];
  /** Budget keys that matched no chunk (a removed feature): reported, not failed. */
  readonly stale: readonly string[];
}

export const KB = 1000;

const WORKER_FILE = /(?:^|\/)([\w-]+)\.worker-[\w-]+\.js$/;
/** A web worker's chunk (vite.config.ts WORKER_CHUNK_FILE_NAMES). */
const WORKER_CHUNK = /(?:^|\/)worker-chunk-[\w.-]+\.js$/;

/** The chunks a script file imports, by path relative to the web dir: statically, and with `import()`. */
export interface FileImports {
  readonly static: readonly string[];
  readonly dynamic: readonly string[];
}

export type ImportsOf = (file: string) => FileImports;

const NO_IMPORTS: ImportsOf = () => ({ static: [], dynamic: [] });

/** A built ES module's relative imports (`from"./x.js"`, `import"./x.js"`, `import("./x.js")`), resolved from `file`. */
export function importsInCode(file: string, code: string): FileImports {
  const dir = path.posix.dirname(file);
  const resolve = (specifier: string): string => path.posix.normalize(path.posix.join(dir, specifier));
  const found = (pattern: RegExp): string[] => [...code.matchAll(pattern)].map((match) => resolve(match[1] ?? ''));
  return {
    static: found(/(?:\bfrom|\bimport)\s*["'`](\.{1,2}\/[\w./-]+\.js)["'`]/g),
    dynamic: found(/\bimport\(\s*["'`](\.{1,2}\/[\w./-]+\.js)["'`]\s*\)/g),
  };
}

/**
 * Each worker's rows: `worker:<name>` (its file and the chunks it imports statically, transitively) and
 * `worker:<name>:lazy` (every chunk it reaches through `import()` and their static imports, minus the first set).
 */
function workerGroups(
  files: readonly string[],
  importsOf: ImportsOf,
): Map<string, { kind: ChunkKind; files: string[] }> {
  const groups = new Map<string, { kind: ChunkKind; files: string[] }>();
  const closure = (roots: readonly string[], into: Set<string>): void => {
    const visit = (file: string): void => {
      if (into.has(file) || !files.includes(file)) return;
      into.add(file);
      for (const next of importsOf(file).static) visit(next);
    };
    for (const root of roots) visit(root);
  };
  for (const file of [...files].sort()) {
    const name = WORKER_FILE.exec(file)?.[1];
    if (name === undefined) continue;
    const startup = new Set<string>();
    closure([file], startup);
    const lazy = new Set<string>();
    let frontier = [...startup];
    while (frontier.length > 0) {
      const reached = new Set<string>();
      closure(
        frontier.flatMap((each) => importsOf(each).dynamic),
        reached,
      );
      frontier = [...reached].filter((each) => !startup.has(each) && !lazy.has(each));
      for (const each of frontier) lazy.add(each);
    }
    groups.set(`worker:${name}`, {
      kind: 'worker',
      files: [file, ...[...startup].filter((each) => each !== file).sort()],
    });
    if (lazy.size > 0) groups.set(`worker:${name}:lazy`, { kind: 'worker', files: [...lazy].sort() });
  }
  return groups;
}

/** Groups the build's .js/.css files (paths relative to the web dir, e.g. `assets/index-x.js`) into budget keys. */
export function groupChunks(
  manifest: Manifest,
  files: readonly string[],
  importsOf: ImportsOf = NO_IMPORTS,
): ChunkGroup[] {
  const keyOf = new Map<string, { key: string; kind: ChunkKind }>();
  const beforePaint = staticClosure(manifest, 'index.html');
  const imported = new Set(
    Object.values(manifest).flatMap((chunk) => [...(chunk.imports ?? []), ...(chunk.dynamicImports ?? [])]),
  );
  for (const [id, chunk] of Object.entries(manifest)) {
    if (beforePaint.has(id) && chunk.file.endsWith('.js')) keyOf.set(chunk.file, { key: 'entry', kind: 'entry' });
    else if (chunk.isDynamicEntry === true && !imported.has(id)) {
      keyOf.set(chunk.file, { key: `unreachable:${chunk.src ?? id}`, kind: 'unreachable' });
    } else if (chunk.isDynamicEntry === true) keyOf.set(chunk.file, { key: chunk.src ?? id, kind: 'lazy' });
  }
  const groups = new Map<string, { kind: ChunkKind; files: string[] }>();
  const add = (key: string, kind: ChunkKind, file: string): void => {
    const group = groups.get(key) ?? { kind, files: [] };
    group.files.push(file);
    groups.set(key, group);
  };
  // A shared chunk that no route (a lazy chunk the entry imports) loads, only lazy chunks deeper down (an editor's
  // engine, a grammar, a tab's view), is `deferred`: it never loads with a tab, and those lazy chunks count it in
  // their loads already. A chunk nothing imports stays `shared` (the conservative side).
  const routes = new Set([...beforePaint].flatMap((id) => manifest[id]?.dynamicImports ?? []));
  const withRoutes = new Set([...routes].flatMap((id) => [...staticClosure(manifest, id)]));
  const withLazy = new Set(
    Object.entries(manifest)
      .filter(([, chunk]) => chunk.isDynamicEntry === true)
      .flatMap(([id]) => [...staticClosure(manifest, id)]),
  );
  const keyByFile = new Map(Object.entries(manifest).map(([id, chunk]) => [chunk.file, id]));
  const sharedKey = (file: string): string => {
    const id = keyByFile.get(file);
    return id !== undefined && withLazy.has(id) && !withRoutes.has(id) ? 'deferred' : 'shared';
  };
  const workers = workerGroups(files, importsOf);
  const inWorkers = new Set([...workers.values()].flatMap((group) => group.files));
  for (const [key, group] of workers) groups.set(key, group);
  for (const file of [...files].sort()) {
    const known = keyOf.get(file);
    if (inWorkers.has(file)) continue;
    if (file.endsWith('.css')) add('css', 'css', file);
    else if (WORKER_CHUNK.test(file)) add('unreachable:worker-chunks', 'unreachable', file);
    else if (known) add(known.key, known.kind, file);
    else if (/\.m?js$/.test(file)) add(sharedKey(file), 'shared', file);
  }
  // A lazy chunk's row also counts the chunks it loads that were not loaded already (its own file first; shared
  // chunks stay in `shared` too).
  const present = new Set(files);
  for (const [id, chunk] of Object.entries(manifest)) {
    const own = keyOf.get(chunk.file);
    const group = own?.kind === 'lazy' ? groups.get(own.key) : undefined;
    if (group === undefined) continue;
    const others = [...loadsWith(manifest, id)]
      .map((key) => manifest[key]?.file ?? '')
      .filter((file) => file !== chunk.file && /\.m?js$/.test(file) && present.has(file));
    group.files.push(...others.sort());
  }
  return [...groups].map(([key, { kind, files: groupFiles }]) => ({ key, kind, files: groupFiles }));
}

/** Compares measured chunks with the budgets (kB in config → bytes here). */
export function compareBudgets(chunks: readonly MeasuredChunk[], budgets: SizeBudgets): SizeReport {
  const rows = chunks.map((chunk): BudgetRow => {
    if (chunk.kind === 'unreachable') return { ...chunk, budget: undefined, fromDefault: false, over: false };
    const listed = budgets.chunks[chunk.key];
    const fallback = chunk.kind === 'lazy' ? budgets.lazyDefault : undefined;
    const kilobytes = listed ?? fallback;
    const budget = kilobytes === undefined ? undefined : Math.round(kilobytes * KB);
    return {
      ...chunk,
      budget,
      fromDefault: listed === undefined && fallback !== undefined,
      over: budget === undefined || chunk.gzip > budget,
    };
  });
  const seen = new Set(chunks.map((chunk) => chunk.key));
  return {
    rows,
    failures: rows.filter((row) => row.over),
    stale: Object.keys(budgets.chunks).filter((key) => !seen.has(key)),
  };
}

const HINTS: Readonly<Record<ChunkKind, string>> = {
  entry:
    'The entry runs before first paint. Lazy-load page code (it belongs in a feature route.tsx), and look for an ' +
    'accidental heavy import in main.tsx, src/app or packages/ui/src (a whole package where one function would do, a parser ' +
    'or chart library pulled onto the start path).',
  lazy:
    'This is what opening it downloads: its chunk and the shared chunks it loads. Split rarely used parts of the ' +
    'page behind import() (a dialog, an editor, a big table), and look for an accidental heavy import (a ' +
    'worker-only package, a whole library where one function would do), here or in a shared component it uses.',
  shared:
    'Code used by several lazy chunks is hoisted here. Look for a heavy module that more than one route imports ' +
    'and lazy-load it, or keep it in the one route that needs it.',
  css:
    'Look for duplicated rules, a stylesheet imported from many places, or a third-party CSS file; style with ' +
    'tokens in CSS modules next to the component.',
  unreachable: 'Nothing imports this chunk, so no page loads it: it is never over budget.',
  worker:
    'Workers are single files: everything they import ships inside them. Look for a new dependency, a full build ' +
    'where a core/slim entry exists, or data that should be fetched instead of bundled.',
};

const kb = (bytes: number): string => `${(bytes / KB).toFixed(1)} kB`;

/**
 * The config/budgets.ts line for a chunk at its measured size plus ~10% headroom (rounded up to half a kB), with the
 * comment it needs: paste it in `SIZE_BUDGETS.chunks` (replacing the old line) and finish the reason.
 */
export function suggestedBudgetLine(key: string, gzipBytes: number): string {
  const name = /^[A-Za-z_$][\w$]*$/.test(key) ? key : `'${key}'`;
  const value = Math.ceil(Number(((gzipBytes / KB) * 1.1 * 2).toFixed(3))) / 2;
  return `// measured ${kb(gzipBytes)}: <why it grew>\n${name}: ${String(value)},`;
}

export function formatReport(report: SizeReport): string {
  const keyWidth = Math.max(5, ...report.rows.map((row) => row.key.length));
  const lines = [
    `${'chunk'.padEnd(keyWidth)}  ${'gzip'.padStart(10)}  ${'budget'.padStart(10)}  ${'brotli'.padStart(10)}  ${'raw'.padStart(10)}`,
    ...[...report.rows]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((row) => {
        const budget =
          row.kind === 'unreachable'
            ? 'never loads'
            : row.budget === undefined
              ? 'none'
              : `${kb(row.budget)}${row.fromDefault ? '*' : ''}`;
        const mark = row.over ? '  ✗' : '';
        return `${row.key.padEnd(keyWidth)}  ${kb(row.gzip).padStart(10)}  ${budget.padStart(10)}  ${kb(row.brotli).padStart(10)}  ${kb(row.raw).padStart(10)}${mark}`;
      }),
  ];
  if (report.rows.some((row) => row.fromDefault)) lines.push('* lazyDefault (no budget of its own)');
  for (const key of report.stale) {
    lines.push(`note: budget '${key}' matches no chunk (removed?); delete it from config/budgets.ts.`);
  }
  if (report.failures.length > 0) {
    lines.push('', `${String(report.failures.length)} chunk(s) over budget:`);
    for (const row of report.failures) {
      const [own = '', ...loaded] = row.files;
      const files =
        row.kind === 'lazy' && loaded.length > 0
          ? `${own} + ${String(loaded.length)} chunk(s) it loads`
          : row.files.join(', ');
      if (row.budget === undefined) {
        lines.push(`  ✗ ${row.key} (${files}): ${kb(row.gzip)} gzip and no budget.`);
        lines.push(`    Add '${row.key}' to config/budgets.ts (current size + ~10%, rounded).`);
      } else {
        const growth = row.gzip - row.budget;
        lines.push(
          `  ✗ ${row.key} (${files}): ${kb(row.gzip)} gzip > budget ${kb(row.budget)} (+${kb(growth)}, ${String(Math.round((row.gzip / row.budget) * 100))}%).`,
        );
      }
      lines.push(`    hint: ${HINTS[row.kind]}`);
      lines.push(
        '    if intended, the line for config/budgets.ts:',
        ...suggestedBudgetLine(row.key, row.gzip)
          .split('\n')
          .map((line) => `      ${line}`),
      );
    }
    lines.push(
      '',
      'If the growth is intended, raise the budget in config/budgets.ts in the same commit and say why in the message.',
    );
  }
  return lines.join('\n');
}

interface FileSize {
  readonly raw: number;
  readonly gzip: number;
  readonly brotli: number;
}

/** Each file is compressed once, however many groups count it (a shared chunk is in every route that loads it). */
const sizes = new Map<string, FileSize>();

function fileSize(file: string): FileSize {
  const known = sizes.get(file);
  if (known !== undefined) return known;
  const bytes = readFileSync(file);
  const size = {
    raw: bytes.length,
    gzip: gzipSync(bytes).length,
    brotli: brotliCompressSync(bytes, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length },
    }).length,
  };
  sizes.set(file, size);
  return size;
}

function measure(group: ChunkGroup, webDir: string): MeasuredChunk {
  let raw = 0;
  let gzip = 0;
  let brotli = 0;
  for (const file of group.files) {
    const size = fileSize(path.join(webDir, file));
    raw += size.raw;
    gzip += size.gzip;
    brotli += size.brotli;
  }
  return { ...group, raw, gzip, brotli };
}

function listFiles(dir: string, rel = ''): string[] {
  return readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((entry) => {
    const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === '.vite' ? [] : listFiles(dir, relPath);
    return /\.(?:m?js|css)$/.test(entry.name) ? [relPath] : [];
  });
}

// ── growth guard ──────────────────────────────────────────────────────────────────────────────────

/** How much the entry or a worker row may grow (gzip bytes) over the recorded build before the check fails. */
export const GROWTH_LIMIT = 2 * KB;

/** The recorded build (config/size-baseline.json): per guarded row, its gzip size and raw bytes per module. */
export interface SizeBaseline {
  readonly rows: Readonly<
    Record<string, { readonly gzip: number; readonly modules: Readonly<Record<string, number>> }>
  >;
}

/** Rows the growth guard watches: the entry (before first paint) and every worker row. */
export const isGuarded = (row: Pick<MeasuredChunk, 'kind'>): boolean => row.kind === 'entry' || row.kind === 'worker';

/** Modules under this many raw bytes are summed into one line of the baseline (keeps the file readable). */
const SMALL_MODULE = 200;
const SMALL_MODULES = '(modules under 200 B)';

/** The baseline entry for a row: its gzip and its modules' raw bytes (small ones summed). */
export function baselineRow(gzip: number, modules: ModuleBytes): SizeBaseline['rows'][string] {
  const out: Record<string, number> = {};
  let small = 0;
  for (const [name, bytes] of [...modules].sort(([a], [b]) => a.localeCompare(b))) {
    if (bytes < SMALL_MODULE) small += bytes;
    else out[name] = bytes;
  }
  if (small > 0) out[SMALL_MODULES] = small;
  return { gzip, modules: out };
}

export interface Growth {
  readonly row: MeasuredChunk;
  readonly before: number;
  /** The modules that changed, biggest growth first (raw bytes). */
  readonly changes: ReturnType<typeof moduleChanges>;
}

/** Guarded rows grown by more than GROWTH_LIMIT since the baseline, with the modules behind it. */
export function growthOver(
  rows: readonly MeasuredChunk[],
  baseline: SizeBaseline,
  modulesOf: (row: MeasuredChunk) => ModuleBytes,
): Growth[] {
  return rows.flatMap((row) => {
    const recorded = baseline.rows[row.key];
    if (!isGuarded(row) || recorded === undefined || row.gzip - recorded.gzip <= GROWTH_LIMIT) return [];
    const current = new Map<string, number>();
    let small = 0;
    for (const [name, bytes] of modulesOf(row)) {
      if (bytes >= SMALL_MODULE || name in recorded.modules) current.set(name, bytes);
      else small += bytes;
    }
    if (small > 0) current.set(SMALL_MODULES, small);
    return [{ row, before: recorded.gzip, changes: moduleChanges(recorded.modules, current) }];
  });
}

/** The failure text for rows that grew: which row, its files, and the modules that grew (≈ gzip at the row's ratio). */
export function formatGrowth(growths: readonly Growth[], top = 8): string {
  const lines: string[] = [];
  for (const { row, before, changes } of growths) {
    const ratio = row.raw === 0 ? 0 : row.gzip / row.raw;
    lines.push(
      `  ✗ ${row.key} grew ${kb(row.gzip - before)} gzip since the recorded build (config/size-baseline.json): ` +
        `${kb(row.gzip)}, was ${kb(before)}.`,
      `    files: ${row.files.join(', ')}`,
      '    modules that changed (raw minified bytes, ≈ gzip at this row’s ratio):',
    );
    for (const change of changes.slice(0, top)) {
      const delta = change.after - change.before;
      const note = change.before === 0 ? ' (new)' : change.after === 0 ? ' (gone)' : '';
      const sign = delta >= 0 ? '+' : '';
      lines.push(
        `      ${`${sign}${kb(delta)}`.padStart(10)} (≈ ${sign}${kb(delta * ratio)})  ${change.module}${note}`,
      );
    }
    if (changes.length > top) lines.push(`      … and ${String(changes.length - top)} more`);
  }
  lines.push(
    '',
    `The entry and the workers may grow at most ${kb(GROWTH_LIMIT)} over the recorded build. If the growth is ` +
      'intended, run `pnpm check:size --record` after the build and say why in the commit (and in config/budgets.ts ' +
      'when it needs more budget).',
  );
  return lines.join('\n');
}

/** The rows' modules, from each file's source map in the meta dir (`<file>.map`); unmapped when a map is missing. */
function modulesReader(webDir: string, metaDir: string): (row: MeasuredChunk) => ModuleBytes {
  const perFile = new Map<string, ModuleBytes>();
  const ofFile = (file: string): ModuleBytes => {
    const known = perFile.get(file);
    if (known !== undefined) return known;
    const code = readFileSync(path.join(webDir, file), 'utf8');
    const mapFile = [path.join(metaDir, `${file}.map`), path.join(webDir, `${file}.map`)].find((each) =>
      existsSync(each),
    );
    const bytes: ModuleBytes =
      mapFile === undefined
        ? new Map([[`(no source map: ${file})`, Buffer.byteLength(code)]])
        : moduleBytes(code, JSON.parse(readFileSync(mapFile, 'utf8')) as Parameters<typeof moduleBytes>[1]);
    perFile.set(file, bytes);
    return bytes;
  };
  return (row) => mergeModuleBytes(row.files.filter((file) => /\.m?js$/.test(file)).map(ofFile));
}

const BASELINE_FILE = 'config/size-baseline.json';

function main(): void {
  const { values } = parseArgs({
    options: {
      'web-dir': { type: 'string', default: 'dist/web' },
      'meta-dir': { type: 'string', default: 'dist/web-meta' },
      record: { type: 'boolean', default: false },
      modules: { type: 'string' },
    },
    strict: true,
  });
  const webDir = path.resolve(REPO_ROOT, values['web-dir']);
  const metaDir = path.resolve(REPO_ROOT, values['meta-dir']);
  const manifestPath = [path.join(metaDir, '.vite/manifest.json'), path.join(webDir, '.vite/manifest.json')].find(
    (candidate) => existsSync(candidate),
  );
  if (!existsSync(webDir) || manifestPath === undefined) {
    console.error(
      `check-size: no production web build at ${values['web-dir']} (with its manifest); run \`pnpm exec vite build --mode web\` first.`,
    );
    process.exit(1);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;
  const importsOf: ImportsOf = (file) =>
    /\.m?js$/.test(file) ? importsInCode(file, readFileSync(path.join(webDir, file), 'utf8')) : NO_IMPORTS(file);
  const chunks = groupChunks(manifest, listFiles(webDir), importsOf).map((group) => measure(group, webDir));
  const modulesOf = modulesReader(webDir, metaDir);

  if (values.modules !== undefined) {
    const row = chunks.find((chunk) => chunk.key === values.modules);
    if (row === undefined) {
      console.error(`check-size: no row '${values.modules}' (rows: ${chunks.map((chunk) => chunk.key).join(', ')})`);
      process.exit(1);
    }
    const ratio = row.raw === 0 ? 0 : row.gzip / row.raw;
    console.log(`check-size: ${row.key}, ${kb(row.gzip)} gzip, ${kb(row.raw)} raw; modules (raw, ≈ gzip):`);
    for (const [name, bytes] of [...modulesOf(row)].sort((a, b) => b[1] - a[1]).slice(0, 60)) {
      console.log(`${kb(bytes).padStart(10)} ${`(≈ ${kb(bytes * ratio)})`.padStart(12)}  ${name}`);
    }
    return;
  }

  const baselinePath = path.join(REPO_ROOT, BASELINE_FILE);
  if (values.record) {
    const rows = Object.fromEntries(
      chunks.filter(isGuarded).map((row) => [row.key, baselineRow(row.gzip, modulesOf(row))] as const),
    );
    const baseline = {
      _: 'Generated by `pnpm check:size --record` from the production web build: the gzip size and the raw bytes per module of the entry and every worker row. Never edit by hand; scripts/check-size.ts fails a row that grows more than 2 kB over it.',
      rows,
    };
    writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
    console.log(`check-size: recorded ${String(Object.keys(rows).length)} rows in ${BASELINE_FILE}`);
    return;
  }

  const report = compareBudgets(chunks, SIZE_BUDGETS);
  const baseline = existsSync(baselinePath) ? (JSON.parse(readFileSync(baselinePath, 'utf8')) as SizeBaseline) : null;
  const growths = baseline === null ? [] : growthOver(chunks, baseline, modulesOf);
  const output = formatReport(report);
  const guard =
    baseline === null
      ? `note: no ${BASELINE_FILE}: the growth guard is off until \`pnpm check:size --record\` writes it.`
      : chunks
          .filter((row) => isGuarded(row) && baseline.rows[row.key] !== undefined)
          .map(
            (row) =>
              `${row.key}: ${kb(row.gzip - (baseline.rows[row.key]?.gzip ?? row.gzip))} since the recorded build`,
          )
          .join('; ');
  if (report.failures.length > 0 || growths.length > 0) {
    console.error(`check-size: ${values['web-dir']} (gzip, kB = 1000 bytes)\n${output}`);
    if (growths.length > 0)
      console.error(`\n${String(growths.length)} row(s) grew too much:\n${formatGrowth(growths)}`);
    process.exit(1);
  }
  console.log(`check-size: ${values['web-dir']} is within budget (gzip, kB = 1000 bytes)\n${output}\n${guard}`);
}

if (import.meta.main) main();

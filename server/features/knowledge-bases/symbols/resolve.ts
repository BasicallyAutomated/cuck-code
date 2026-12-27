/**
 * Turning what a file says it uses into edges (design § 8): an import specifier into the file it names, and a call or
 * reference into the symbol it most likely means. Pure: the tag job (../systems/jobs.ts) builds the indexes once per
 * base from the file list, the manifests and the symbols, then resolves every raw reference in memory.
 *
 * Imports resolve by the language's own rules (relative paths, tsconfig `paths`, workspace package names to their
 * entry, Python package paths, Rust `crate::`/`mod`, C/C++ `#include` beside the file then by unique suffix, Go module
 * paths, Java packages). What stays outside the project is an `external` target (`npm:react`, `py:numpy`).
 *
 * Calls resolve by the cascade import-map → same-file → same-module → unique-name → suffix → fuzzy, each step with
 * its fixed confidence (RESOLUTION_CONFIDENCE); the first step that finds exactly one target wins.
 */
import type { CodeLanguage } from './languages.ts';

export type Resolution = 'import-map' | 'same-file' | 'same-module' | 'unique-name' | 'suffix' | 'fuzzy';

export const RESOLUTION_CONFIDENCE: Readonly<Record<Resolution, number>> = {
  'import-map': 0.95,
  'same-file': 0.9,
  'same-module': 0.8,
  'unique-name': 0.7,
  suffix: 0.5,
  fuzzy: 0.3,
};

/** The order calls resolve in: the first step with exactly one candidate wins. */
export const CALL_CASCADE: readonly Resolution[] = [
  'import-map',
  'same-file',
  'same-module',
  'unique-name',
  'suffix',
  'fuzzy',
];

const dirOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** `a/b/../c/./d` → `a/c/d`; null when it climbs above the root. */
export function normalizePath(path: string): string | null {
  const out: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(segment);
  }
  return out.join('/');
}

const join = (dir: string, rel: string): string | null => normalizePath(dir === '' ? rel : `${dir}/${rel}`);

// ── Imports ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ResolverIndex {
  readonly files: ReadonlySet<string>;
  /** Workspace package name → its folder (`@autohub/shared` → `packages/shared`). */
  readonly packages: ReadonlyMap<string, string>;
  /** tsconfig `paths`: `@/*` → [`src/*`], resolved from the tsconfig's folder. */
  readonly tsPaths: readonly {
    readonly prefix: string;
    readonly suffix: string;
    readonly targets: readonly string[];
  }[];
  /** go.mod `module` → its folder. */
  readonly goModules: ReadonlyMap<string, string>;
  /** A file's name → every path ending in it (for `#include` and Java packages). */
  readonly byBasename: ReadonlyMap<string, readonly string[]>;
}

export interface Manifest {
  readonly path: string;
  readonly text: string;
}

/** The resolver's indexes over a project's paths and its manifests (package.json, tsconfig*.json, go.mod). */
export function buildResolverIndex(paths: readonly string[], manifests: readonly Manifest[]): ResolverIndex {
  const packages = new Map<string, string>();
  const tsPaths: { prefix: string; suffix: string; targets: string[] }[] = [];
  const goModules = new Map<string, string>();
  for (const manifest of manifests) {
    const dir = dirOf(manifest.path);
    const name = manifest.path.slice(manifest.path.lastIndexOf('/') + 1);
    if (name === 'package.json') {
      const parsed = safeJson(manifest.text);
      const packageName = parsed === null ? undefined : parsed['name'];
      if (typeof packageName === 'string' && packageName !== '' && dir !== '') packages.set(packageName, dir);
    } else if (/^tsconfig.*\.json$/.test(name)) {
      const parsed = safeJson(stripJsonComments(manifest.text));
      const options = parsed?.['compilerOptions'];
      if (typeof options !== 'object' || options === null) continue;
      const record = options as Record<string, unknown>;
      const baseUrl = typeof record['baseUrl'] === 'string' ? record['baseUrl'] : '.';
      const base = join(dir, baseUrl) ?? dir;
      const map = record['paths'];
      if (typeof map !== 'object' || map === null) continue;
      for (const [key, value] of Object.entries(map as Record<string, unknown>)) {
        if (!Array.isArray(value)) continue;
        const star = key.indexOf('*');
        tsPaths.push({
          prefix: star < 0 ? key : key.slice(0, star),
          suffix: star < 0 ? '' : key.slice(star + 1),
          targets: value
            .filter((target): target is string => typeof target === 'string')
            .map((target) => join(base, target) ?? target),
        });
      }
    } else if (name === 'go.mod') {
      const module = /^module\s+(\S+)/m.exec(manifest.text)?.[1];
      if (module !== undefined) goModules.set(module, dir);
    }
  }
  const byBasename = new Map<string, string[]>();
  for (const path of paths) {
    const base = path.slice(path.lastIndexOf('/') + 1);
    const list = byBasename.get(base);
    if (list === undefined) byBasename.set(base, [path]);
    else list.push(path);
  }
  return { files: new Set(paths), packages, tsPaths, goModules, byBasename };
}

function safeJson(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** tsconfig allows comments and trailing commas. */
function stripJsonComments(value: string): string {
  return value
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:"'])\/\/.*$/gm, '$1')
    .replace(/,(\s*[}\]])/g, '$1');
}

export type ImportTarget =
  | { readonly kind: 'file'; readonly path: string; readonly resolution: 'import-map' | 'suffix' }
  | { readonly kind: 'external'; readonly id: string };

const JS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css'];

function firstFile(index: ResolverIndex, candidates: readonly (string | null)[]): string | null {
  for (const candidate of candidates) if (candidate !== null && index.files.has(candidate)) return candidate;
  return null;
}

function jsCandidates(base: string | null): (string | null)[] {
  if (base === null) return [];
  const out: (string | null)[] = [base];
  // TS's ESM style names the emitted `.js`; the source is `.ts`.
  const swapped = base
    .replace(/\.js$/, '.ts')
    .replace(/\.jsx$/, '.tsx')
    .replace(/\.mjs$/, '.mts')
    .replace(/\.cjs$/, '.cts');
  if (swapped !== base) out.push(swapped, base.replace(/\.js$/, '.tsx'));
  for (const extension of JS_EXTENSIONS) out.push(base + extension);
  for (const extension of JS_EXTENSIONS) out.push(`${base}/index${extension}`);
  return out;
}

function packageEntry(index: ResolverIndex, dir: string, sub: string): string | null {
  if (sub === '')
    return firstFile(index, [
      ...['src/index', 'index', 'src/main', 'main', 'src/lib'].flatMap((name) =>
        jsCandidates(join(dir, name)).slice(1),
      ),
    ]);
  return firstFile(index, [...jsCandidates(join(dir, sub)), ...jsCandidates(join(dir, `src/${sub}`))]);
}

const npmName = (spec: string): string =>
  spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : (spec.split('/')[0] ?? spec);

function resolveJs(index: ResolverIndex, from: string, spec: string): ImportTarget | null {
  if (spec.startsWith('.')) {
    const found = firstFile(index, jsCandidates(join(dirOf(from), spec)));
    return found === null ? null : { kind: 'file', path: found, resolution: 'import-map' };
  }
  if (spec.startsWith('/')) return null;
  for (const alias of index.tsPaths) {
    if (!spec.startsWith(alias.prefix) || !spec.endsWith(alias.suffix)) continue;
    const middle = spec.slice(alias.prefix.length, spec.length - alias.suffix.length);
    for (const target of alias.targets) {
      const found = firstFile(index, jsCandidates(target.replace('*', middle)));
      if (found !== null) return { kind: 'file', path: found, resolution: 'import-map' };
    }
  }
  const name = npmName(spec);
  const dir = index.packages.get(name);
  if (dir !== undefined) {
    const found = packageEntry(index, dir, spec.slice(name.length).replace(/^\//, ''));
    if (found !== null) return { kind: 'file', path: found, resolution: 'import-map' };
  }
  if (spec.startsWith('node:')) return { kind: 'external', id: spec };
  return { kind: 'external', id: `npm:${name}` };
}

function resolvePython(index: ResolverIndex, from: string, spec: string): ImportTarget | null {
  const dots = /^\.*/.exec(spec)?.[0].length ?? 0;
  const parts = spec
    .slice(dots)
    .split('.')
    .filter((part) => part !== '');
  const tryBase = (base: string | null): string | null => {
    if (base === null) return null;
    const stem = parts.length === 0 ? base : join(base, parts.join('/'));
    return stem === null ? null : firstFile(index, [`${stem}.py`, `${stem}/__init__.py`, `${stem}.pyi`]);
  };
  if (dots > 0) {
    let base: string | null = dirOf(from);
    for (let up = 1; up < dots && base !== null; up += 1) base = base === '' ? null : dirOf(base);
    const found = tryBase(base);
    return found === null ? null : { kind: 'file', path: found, resolution: 'import-map' };
  }
  // An absolute import: the nearest ancestor folder that holds the package (a source root), then the project root.
  let dir: string | null = dirOf(from);
  while (dir !== null) {
    const found = tryBase(dir);
    if (found !== null) return { kind: 'file', path: found, resolution: 'import-map' };
    dir = dir === '' ? null : dirOf(dir);
  }
  return { kind: 'external', id: `py:${parts[0] ?? spec}` };
}

function crateSrcOf(index: ResolverIndex, from: string): string | null {
  let dir: string | null = dirOf(from);
  while (dir !== null) {
    const src = dir === '' ? 'src' : `${dir}/src`;
    if (index.files.has(`${src}/lib.rs`) || index.files.has(`${src}/main.rs`)) return src;
    if (index.files.has(dir === '' ? 'lib.rs' : `${dir}/lib.rs`)) return dir;
    dir = dir === '' ? null : dirOf(dir);
  }
  return null;
}

function resolveRust(index: ResolverIndex, from: string, spec: string, kind: string): ImportTarget | null {
  const moduleDir = (): string => {
    const name = from.slice(from.lastIndexOf('/') + 1);
    return ['mod.rs', 'lib.rs', 'main.rs'].includes(name) ? dirOf(from) : from.replace(/\.rs$/, '');
  };
  const rustFile = (base: string | null, parts: readonly string[]): string | null => {
    if (base === null) return null;
    for (let length = parts.length; length > 0; length -= 1) {
      const stem = join(base, parts.slice(0, length).join('/'));
      const found = firstFile(index, [stem === null ? null : `${stem}.rs`, stem === null ? null : `${stem}/mod.rs`]);
      if (found !== null) return found;
    }
    return null;
  };
  if (kind === 'mod') {
    const found = rustFile(moduleDir(), [spec]);
    return found === null ? null : { kind: 'file', path: found, resolution: 'import-map' };
  }
  const parts = spec
    .replace(/\{.*$/s, '')
    .split('::')
    .filter((part) => part !== '' && part !== '*');
  const head = parts[0];
  if (head === 'crate') {
    const found = rustFile(crateSrcOf(index, from), parts.slice(1));
    return found === null ? null : { kind: 'file', path: found, resolution: 'import-map' };
  }
  if (head === 'self' || head === 'super') {
    let base: string | null = moduleDir();
    let rest = parts;
    while (rest[0] === 'super' && base !== null) {
      base = base === '' ? null : dirOf(base);
      rest = rest.slice(1);
    }
    if (rest[0] === 'self') rest = rest.slice(1);
    const found = rustFile(base, rest);
    return found === null ? null : { kind: 'file', path: found, resolution: 'import-map' };
  }
  return head === undefined ? null : { kind: 'external', id: `crate:${head}` };
}

/** A path ending in `/<tail>` when exactly one does (a by-suffix guess, as an `-I` search would find it). */
function uniqueSuffix(index: ResolverIndex, tail: string): string | null {
  const base = tail.slice(tail.lastIndexOf('/') + 1);
  const matches = (index.byBasename.get(base) ?? []).filter((path) => path === tail || path.endsWith(`/${tail}`));
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

function resolveInclude(index: ResolverIndex, from: string, spec: string, system: boolean): ImportTarget | null {
  if (!system) {
    const beside = firstFile(index, [join(dirOf(from), spec)]);
    if (beside !== null) return { kind: 'file', path: beside, resolution: 'import-map' };
  }
  const found = uniqueSuffix(index, spec);
  if (found !== null) return { kind: 'file', path: found, resolution: 'suffix' };
  return { kind: 'external', id: `c:${spec}` };
}

function resolveGo(index: ResolverIndex, spec: string): ImportTarget | null {
  for (const [module, dir] of index.goModules) {
    if (spec !== module && !spec.startsWith(`${module}/`)) continue;
    const pkg = join(dir, spec.slice(module.length).replace(/^\//, '')) ?? dir;
    const file = [...index.files]
      .filter((path) => dirOf(path) === pkg && path.endsWith('.go') && !path.endsWith('_test.go'))
      .sort()[0];
    return file === undefined ? null : { kind: 'file', path: file, resolution: 'import-map' };
  }
  return { kind: 'external', id: `go:${spec}` };
}

/** The file (or outside package) an import names, or null when it names something in the project not found. */
export function resolveImport(
  index: ResolverIndex,
  from: string,
  language: CodeLanguage | null,
  spec: string,
  kind: string,
  system: boolean,
): ImportTarget | null {
  switch (language) {
    case 'typescript':
    case 'tsx':
    case 'javascript':
    case 'css':
      return resolveJs(index, from, spec);
    case 'python':
      return resolvePython(index, from, spec);
    case 'rust':
      return resolveRust(index, from, spec, kind);
    case 'c':
    case 'cpp':
      return resolveInclude(index, from, spec, system);
    case 'go':
      return resolveGo(index, spec);
    case 'java': {
      const found = uniqueSuffix(index, `${spec.replace(/\.\*$/, '').replace(/\./g, '/')}.java`);
      return found === null
        ? { kind: 'external', id: `java:${spec}` }
        : { kind: 'file', path: found, resolution: 'suffix' };
    }
    case 'ruby': {
      const found =
        kind === 'require' ? firstFile(index, [join(dirOf(from), `${spec}.rb`), join(dirOf(from), spec)]) : null;
      return found === null
        ? { kind: 'external', id: `gem:${spec}` }
        : { kind: 'file', path: found, resolution: 'import-map' };
    }
    default:
      return null;
  }
}

// ── Calls ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SymbolEntry {
  readonly id: string;
  readonly fileId: string;
  readonly filePath: string;
  readonly name: string;
  readonly qualifiedName: string;
}

export interface CallIndex {
  readonly byName: ReadonlyMap<string, readonly SymbolEntry[]>;
  readonly byLowerName: ReadonlyMap<string, readonly SymbolEntry[]>;
}

export function buildCallIndex(symbols: readonly SymbolEntry[]): CallIndex {
  const byName = new Map<string, SymbolEntry[]>();
  const byLowerName = new Map<string, SymbolEntry[]>();
  for (const symbol of symbols) {
    for (const [map, key] of [
      [byName, symbol.name],
      [byLowerName, symbol.name.toLowerCase()],
    ] as const) {
      const list = map.get(key);
      if (list === undefined) map.set(key, [symbol]);
      else list.push(symbol);
    }
  }
  return { byName, byLowerName };
}

export interface CallSite {
  readonly fromFileId: string;
  readonly fromFilePath: string;
  readonly name: string;
  readonly receiver: string | null;
  /** The files this file's imports resolved to. */
  readonly importedFiles: ReadonlySet<string>;
  /** The symbol making the call (never resolved to itself). */
  readonly fromSymbolId: string | null;
}

export interface CallTarget {
  readonly symbol: SymbolEntry;
  readonly resolution: Resolution;
  readonly confidence: number;
}

/** The fuzzy step only matches names at least this long (a short name matches too much by accident). */
const FUZZY_MIN_NAME = 4;

function candidatesFor(index: CallIndex, site: CallSite, step: Resolution): readonly SymbolEntry[] {
  const all = (index.byName.get(site.name) ?? []).filter((symbol) => symbol.id !== site.fromSymbolId);
  switch (step) {
    case 'import-map':
      return all.filter((symbol) => site.importedFiles.has(symbol.fileId));
    case 'same-file':
      return all.filter((symbol) => symbol.fileId === site.fromFileId);
    case 'same-module':
      return all.filter((symbol) => dirOf(symbol.filePath) === dirOf(site.fromFilePath));
    case 'unique-name':
      return all;
    case 'suffix':
      return site.receiver === null
        ? []
        : all.filter((symbol) => symbol.qualifiedName.endsWith(`${site.receiver ?? ''}.${site.name}`));
    case 'fuzzy':
      return site.name.length < FUZZY_MIN_NAME
        ? []
        : (index.byLowerName.get(site.name.toLowerCase()) ?? []).filter((symbol) => symbol.id !== site.fromSymbolId);
  }
}

/** The one symbol a call most likely means, or null when no step of the cascade finds exactly one. */
export function resolveCall(
  index: CallIndex,
  site: CallSite,
  cascade: readonly Resolution[] = CALL_CASCADE,
): CallTarget | null {
  for (const step of cascade) {
    const found = candidatesFor(index, site, step);
    const only = found.length === 1 ? found[0] : undefined;
    if (only !== undefined) return { symbol: only, resolution: step, confidence: RESOLUTION_CONFIDENCE[step] };
  }
  return null;
}

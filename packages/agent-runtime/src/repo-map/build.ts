/**
 * Builds the repo map (A2.25) from a `RepoSource`: modules, per-file symbols and imports, and the module graph.
 * `build` reuses an earlier index's entry for any file whose size and mtime did not change, so a refresh reads only
 * what moved.
 *
 * A module is the nearest folder with a manifest (package.json, Cargo.toml, go.mod, pyproject.toml). Without one it
 * is the first path segment, and a few container folders (`src`, `server`, `packages`, `apps`, `crates`, `features`)
 * are looked through one level, so `server/features/fleet` and `src/features/code` are modules of their own.
 */
import { extractImports, extractSymbols, languageOf } from './extract.ts';
import { fairSample, MAX_MAP_FILES } from './select.ts';
import type { ModuleEdge, RepoFile, RepoFileEntry, RepoIndex, RepoModule, RepoSource } from './types.ts';

const MANIFESTS = ['package.json', 'Cargo.toml', 'go.mod', 'pyproject.toml'] as const;
const CONTAINERS: ReadonlySet<string> = new Set(['src', 'server', 'packages', 'apps', 'crates', 'features', 'runner']);
/** Folders no map should read (the host's own data folder is added per build: `repoMapSkip`). */
const SKIP = /(^|\/)(node_modules|\.git|dist|build|target|\.next|coverage)(\/|$)/;
export const repoMapSkip = (dataFolder: string | null): ((path: string) => boolean) =>
  dataFolder === null ? (path) => SKIP.test(path) : (path) => SKIP.test(path) || path.split('/').includes(dataFolder);
const MAX_FILE_BYTES = 400_000;
const TS_TRY = ['', '.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js'] as const;

function dirOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '.' : path.slice(0, slash);
}

/** The module a path belongs to, given the manifests' folders. */
export function moduleOf(path: string, manifestDirs: ReadonlySet<string>): string {
  let dir = dirOf(path);
  while (dir !== '.') {
    if (manifestDirs.has(dir)) return dir;
    dir = dirOf(dir);
  }
  const segments = path.split('/');
  if (segments.length === 1) return '.';
  let depth = 1;
  while (depth < segments.length - 1 && CONTAINERS.has(segments[depth - 1] ?? '')) depth += 1;
  return segments.slice(0, depth).join('/');
}

/** `dir` + a relative specifier with `..` resolved; null when it climbs out of the repo. */
function joinRelative(dir: string, specifier: string): string | null {
  const out = dir === '.' ? [] : dir.split('/');
  for (const part of specifier.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(part);
  }
  return out.length === 0 ? null : out.join('/');
}

function resolveRelative(from: string, specifier: string, known: ReadonlySet<string>): string | null {
  const base = joinRelative(dirOf(from), specifier);
  if (base === null) return null;
  for (const suffix of TS_TRY) if (known.has(`${base}${suffix}`)) return `${base}${suffix}`;
  // `./x.js` written for `x.ts`.
  const stripped = base.replace(/\.(m|c)?js$/, '');
  for (const suffix of ['.ts', '.tsx', '.mts']) if (known.has(`${stripped}${suffix}`)) return `${stripped}${suffix}`;
  return null;
}

function resolvePython(from: string, specifier: string, known: ReadonlySet<string>): string | null {
  const dots = /^\.+/.exec(specifier)?.[0].length ?? 0;
  let dir = dirOf(from);
  for (let i = 1; i < dots; i += 1) dir = dirOf(dir);
  const rest = specifier.slice(dots).replaceAll('.', '/');
  const base = rest === '' ? dir : `${dir === '.' ? '' : `${dir}/`}${rest}`;
  for (const candidate of [`${base}.py`, `${base}/__init__.py`]) if (known.has(candidate)) return candidate;
  return null;
}

/** The workspace package a bare specifier names (`@scope/pkg/sub` → `@scope/pkg`), or null. */
function packageOf(specifier: string): string | null {
  if (specifier.startsWith('.') || specifier.startsWith('/')) return null;
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? null);
}

async function packageNames(
  source: RepoSource,
  manifests: readonly string[],
  signal: AbortSignal,
): Promise<ReadonlyMap<string, string>> {
  const names = new Map<string, string>();
  for (const manifest of manifests) {
    if (!manifest.endsWith('package.json')) continue;
    const text = await source.read(manifest, signal);
    if (text === null) continue;
    try {
      const parsed: unknown = JSON.parse(text);
      const name = typeof parsed === 'object' && parsed !== null ? (parsed as { name?: unknown }).name : undefined;
      if (typeof name === 'string') names.set(dirOf(manifest), name);
    } catch {
      // A broken manifest is a module without a name, not a failed map.
    }
  }
  return names;
}

export async function buildRepoIndex(
  source: RepoSource,
  options: {
    readonly now: number;
    /** The host's project data folder (plans, knowledge, lane trees): never mapped. Null: there is none. */
    readonly dataFolder: string | null;
    readonly previous?: RepoIndex | null;
    /** At most this many files (default `MAX_MAP_FILES`): every manifest, then a fair share of every folder (./select.ts). */
    readonly maxFiles?: number;
  },
  signal: AbortSignal,
): Promise<RepoIndex> {
  const skip = repoMapSkip(options.dataFolder);
  const listed: readonly RepoFileEntry[] = (await source.list(signal)).filter((entry) => !skip(entry.path));
  const isManifest = (path: string): boolean => MANIFESTS.some((name) => path === name || path.endsWith(`/${name}`));
  const manifestPaths = listed.filter((entry) => isManifest(entry.path));
  const rest = listed.filter((entry) => !isManifest(entry.path));
  const kept = new Set(
    fairSample(
      rest.map((entry) => entry.path),
      (options.maxFiles ?? MAX_MAP_FILES) - manifestPaths.length,
    ),
  );
  const entries = [...manifestPaths, ...rest.filter((entry) => kept.has(entry.path))];
  const paths = new Set(entries.map((entry) => entry.path));
  const manifestDirs = new Set(manifestPaths.map((entry) => dirOf(entry.path)));
  manifestDirs.delete('.');
  const names = await packageNames(
    source,
    manifestPaths.map((entry) => entry.path),
    signal,
  );
  const byName = new Map<string, string>([...names].map(([dir, name]) => [name, dir]));
  const previous = new Map((options.previous?.files ?? []).map((file) => [file.path, file]));

  const files: RepoFile[] = [];
  for (const entry of entries) {
    const module = moduleOf(entry.path, manifestDirs);
    const reuse = previous.get(entry.path);
    if (reuse?.size === entry.size && reuse.mtimeMs === entry.mtimeMs && reuse.module === module) {
      files.push(reuse);
      continue;
    }
    const language = languageOf(entry.path);
    if (language === null || entry.size > MAX_FILE_BYTES) {
      files.push({ ...entry, module, language, symbols: [], imports: [] });
      continue;
    }
    const text = await source.read(entry.path, signal);
    if (text === null) {
      files.push({ ...entry, module, language, symbols: [], imports: [] });
      continue;
    }
    const imports = extractImports(text, language).map(({ line, specifier }) => {
      let resolved: string | null = null;
      if (language === 'ts')
        resolved = specifier.startsWith('.') ? resolveRelative(entry.path, specifier, paths) : null;
      else if (language === 'py') resolved = resolvePython(entry.path, specifier, paths);
      return { from: entry.path, line, specifier, resolved };
    });
    files.push({ ...entry, module, language, symbols: extractSymbols(entry.path, text, language), imports });
  }

  const moduleOfFile = new Map(files.map((file) => [file.path, file.module]));
  const edges = new Map<string, ModuleEdge>();
  for (const file of files) {
    for (const imp of file.imports) {
      let target: string | null = imp.resolved === null ? null : (moduleOfFile.get(imp.resolved) ?? null);
      if (target === null && imp.resolved === null) {
        const name = packageOf(imp.specifier);
        const dir = name === null ? undefined : byName.get(name);
        if (dir !== undefined) target = dir;
      }
      if (target === null || target === file.module) continue;
      const key = `${file.module}\u0000${target}`;
      if (!edges.has(key)) {
        edges.set(key, {
          from: file.module,
          to: target,
          via: { path: file.path, line: imp.line, specifier: imp.specifier },
        });
      }
    }
  }

  const counts = new Map<string, number>();
  for (const file of files) counts.set(file.module, (counts.get(file.module) ?? 0) + 1);
  const modules: RepoModule[] = [...counts]
    .map(([id, fileCount]) => ({ id, packageName: names.get(id) ?? null, fileCount }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return {
    builtAt: options.now,
    files: files.sort((a, b) => a.path.localeCompare(b.path)),
    modules,
    edges: [...edges.values()].sort((a, b) => `${a.from}>${a.to}`.localeCompare(`${b.from}>${b.to}`)),
  };
}

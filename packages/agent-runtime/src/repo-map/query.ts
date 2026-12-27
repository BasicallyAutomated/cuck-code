/** What the repo map answers (A2.25): which modules a change touches, who depends on them, and where a symbol is. */
import { normalizeRelative } from '../planning/paths.ts';
import type { ModuleEdge, RepoIndex, RepoSymbol } from './types.ts';

export interface ImpactedModule {
  readonly module: string;
  /** `touched`: holds a changed file; `dependent`: imports (directly or through others) a touched module. */
  readonly relation: 'touched' | 'dependent';
  readonly distance: number;
  /** Why it is here, one line per hop: the file and line of each import that joins it to a touched module. */
  readonly why: readonly string[];
}

export interface Impact {
  /** The changed paths the map does not know (new files, other trees): never silently dropped. */
  readonly unknownPaths: readonly string[];
  readonly modules: readonly ImpactedModule[];
}

/** Module of a changed path: the map's file when it knows it, else the module whose folder is its longest prefix. */
function moduleForPath(index: RepoIndex, path: string): string | null {
  const known = index.files.find((file) => file.path === path);
  if (known !== undefined) return known.module;
  let best: string | null = null;
  for (const module of index.modules) {
    if (module.id !== '.' && path.startsWith(`${module.id}/`) && (best === null || module.id.length > best.length)) {
      best = module.id;
    }
  }
  return best;
}

/** "Which modules does this change touch": the modules of the paths, then every module that imports them. */
export function impactOf(index: RepoIndex, paths: readonly string[], maxDistance = 3): Impact {
  const touched = new Set<string>();
  const unknown: string[] = [];
  for (const raw of paths) {
    const path = normalizeRelative(raw);
    const module = path === null ? null : moduleForPath(index, path);
    if (module === null) unknown.push(raw);
    else touched.add(module);
  }
  const into = new Map<string, ModuleEdge[]>();
  for (const edge of index.edges) into.set(edge.to, [...(into.get(edge.to) ?? []), edge]);
  const found = new Map<string, ImpactedModule>();
  for (const module of touched) found.set(module, { module, relation: 'touched', distance: 0, why: [] });
  let frontier = [...touched];
  for (let distance = 1; distance <= maxDistance && frontier.length > 0; distance += 1) {
    const next: string[] = [];
    for (const target of frontier) {
      for (const edge of into.get(target) ?? []) {
        if (found.has(edge.from)) continue;
        const parent = found.get(target);
        found.set(edge.from, {
          module: edge.from,
          relation: 'dependent',
          distance,
          why: [
            `${edge.via.path}:${String(edge.via.line)} imports ${edge.via.specifier} (${edge.to})`,
            ...(parent?.why ?? []),
          ],
        });
        next.push(edge.from);
      }
    }
    frontier = next;
  }
  const modules = [...found.values()].sort((a, b) => a.distance - b.distance || a.module.localeCompare(b.module));
  return { unknownPaths: unknown, modules };
}

export interface SymbolHit extends RepoSymbol {
  readonly module: string;
  readonly match: 'exact' | 'prefix' | 'substring' | 'case-insensitive';
}

const RANK: Readonly<Record<SymbolHit['match'], number>> = { exact: 0, 'case-insensitive': 1, prefix: 2, substring: 3 };

/** Code search by symbol name: exact first, then the same name in other case, then prefix, then substring. */
export function findSymbol(index: RepoIndex, query: string, limit = 20): readonly SymbolHit[] {
  const wanted = query.trim();
  if (wanted === '') return [];
  const lower = wanted.toLowerCase();
  const hits: SymbolHit[] = [];
  for (const file of index.files) {
    for (const symbol of file.symbols) {
      let match: SymbolHit['match'] | null = null;
      if (symbol.name === wanted) match = 'exact';
      else if (symbol.name.toLowerCase() === lower) match = 'case-insensitive';
      else if (symbol.name.toLowerCase().startsWith(lower)) match = 'prefix';
      else if (symbol.name.toLowerCase().includes(lower)) match = 'substring';
      if (match !== null) hits.push({ ...symbol, module: file.module, match });
    }
  }
  return hits
    .sort(
      (a, b) =>
        RANK[a.match] - RANK[b.match] ||
        Number(b.exported) - Number(a.exported) ||
        a.path.localeCompare(b.path) ||
        a.line - b.line,
    )
    .slice(0, limit);
}

/** A one-screen outline of the map (the brief's module map): each module, its size, what it imports. */
export function moduleMapText(index: RepoIndex): string {
  const lines: string[] = [];
  for (const module of index.modules) {
    const uses = index.edges.filter((edge) => edge.from === module.id).map((edge) => edge.to);
    const name = module.packageName === null ? '' : ` (${module.packageName})`;
    lines.push(
      `- ${module.id}${name}: ${String(module.fileCount)} files${uses.length > 0 ? `; uses ${uses.join(', ')}` : ''}`,
    );
  }
  return lines.join('\n');
}

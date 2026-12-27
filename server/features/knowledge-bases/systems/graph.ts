/**
 * Reading the index's graph for the system-aware tools (../tools): the symbols that matter most in a system, which
 * systems reach into it, and a symbol's neighbours. Only RESOLVED edges are read (confidence > 0): the raw `spec:` /
 * `ref:` placeholders the analyzer wrote are never an answer.
 *
 * Ranking: `entryPointsBySystem` ranks a system's symbols by the resolved references into them (one window query for
 * every system); `pageRank` (personalized, Aider's repo-map idea) orders one system's symbols for `system_overview`.
 */
import { sql } from 'kysely';
import type { SymbolKind } from '../../../../src/api/contract/knowledge-index.ts';
import type { KnowledgeDb } from '../repo.ts';

export interface RankedSymbol {
  readonly id: string;
  readonly qualifiedName: string;
  readonly kind: SymbolKind;
  readonly path: string;
  readonly line: number;
  readonly signature: string | null;
  readonly score: number;
}

/** Symbol kinds that make poor entry points (a test is not where a system starts). */
const NOT_ENTRY = ['test', 'route', 'column', 'other'];

/** Per system: its `perSystem` most-referenced symbols, from the files whose HOME it is. */
export async function entryPointsBySystem(
  db: KnowledgeDb,
  baseId: string,
  perSystem = 5,
): Promise<Map<string, RankedSymbol[]>> {
  const rows = await sql<{
    system_id: string;
    id: string;
    qualified_name: string;
    kind: SymbolKind;
    path: string;
    start_line: number;
    signature: string | null;
    n: number | string;
  }>`
    with homed as (
      select a.system_id, y.id, y.qualified_name, y.kind, y.start_line, y.signature, f.path, y.exported
      from knowledge_item_systems a
      join knowledge_symbols y on y.file_id = a.item_id
      join knowledge_files f on f.id = y.file_id
      where a.knowledge_base_id = ${baseId} and a.item_type = 'file' and a.role = 'home' and a.confidence > 0
        and y.kind not in (${sql.join(NOT_ENTRY)})
    ),
    degree as (
      select to_id, count(*) as n from knowledge_edges
      where knowledge_base_id = ${baseId} and to_type = 'symbol' and confidence > 0
      group by to_id
    ),
    ranked as (
      select h.*, coalesce(d.n, 0) as n,
        row_number() over (partition by h.system_id order by coalesce(d.n, 0) desc, h.exported desc, h.qualified_name) as r
      from homed h left join degree d on d.to_id = h.id
    )
    select system_id, id, qualified_name, kind, path, start_line, signature, n from ranked where r <= ${perSystem}
    order by system_id, r`.execute(db);
  const out = new Map<string, RankedSymbol[]>();
  for (const row of rows.rows) {
    const list = out.get(row.system_id) ?? [];
    list.push({
      id: row.id,
      qualifiedName: row.qualified_name,
      kind: row.kind,
      path: row.path,
      line: row.start_line,
      signature: row.signature,
      score: Number(row.n),
    });
    out.set(row.system_id, list);
  }
  return out;
}

/**
 * Personalized PageRank over a directed graph (damping 0.85): a node's rank flows to what it references, so the
 * symbols many others lean on rank high; `personal` weights where a random walk restarts.
 */
export function pageRank(
  nodes: readonly string[],
  edges: readonly { readonly from: string; readonly to: string; readonly weight: number }[],
  personal: ReadonlyMap<string, number> = new Map(),
  iterations = 30,
): Map<string, number> {
  const n = nodes.length;
  if (n === 0) return new Map();
  const index = new Map(nodes.map((node, i) => [node, i]));
  const outWeight = new Float64Array(n);
  const adjacency: { to: number; weight: number }[][] = nodes.map(() => []);
  for (const edge of edges) {
    const from = index.get(edge.from);
    const to = index.get(edge.to);
    if (from === undefined || to === undefined || from === to) continue;
    adjacency[from]?.push({ to, weight: edge.weight });
    outWeight[from] = (outWeight[from] ?? 0) + edge.weight;
  }
  const restart = new Float64Array(n);
  const personalTotal = [...personal.values()].reduce((sum, value) => sum + value, 0);
  for (let i = 0; i < n; i += 1)
    restart[i] = personalTotal > 0 ? (personal.get(nodes[i] ?? '') ?? 0) / personalTotal : 1 / n;
  let rank = Float64Array.from(restart);
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const next = new Float64Array(n);
    let dangling = 0;
    for (let i = 0; i < n; i += 1) {
      const weight = outWeight[i] ?? 0;
      const value = rank[i] ?? 0;
      if (weight === 0) {
        dangling += value;
        continue;
      }
      for (const edge of adjacency[i] ?? [])
        next[edge.to] = (next[edge.to] ?? 0) + (0.85 * value * edge.weight) / weight;
    }
    for (let i = 0; i < n; i += 1) next[i] = (next[i] ?? 0) + (0.15 + 0.85 * dangling) * (restart[i] ?? 0);
    rank = next;
  }
  return new Map(nodes.map((node, i) => [node, rank[i] ?? 0]));
}

/** A system's symbols ordered by PageRank over the resolved references among them (references from outside count). */
export async function rankedSymbolsOf(
  db: KnowledgeDb,
  baseId: string,
  fileIds: readonly string[],
): Promise<RankedSymbol[]> {
  if (fileIds.length === 0) return [];
  const symbols: {
    id: string;
    qualified_name: string;
    kind: SymbolKind;
    start_line: number;
    signature: string | null;
    path: string;
  }[] = [];
  for (let i = 0; i < fileIds.length; i += 500)
    symbols.push(
      ...(await db
        .selectFrom('knowledge_symbols as y')
        .innerJoin('knowledge_files as f', 'f.id', 'y.file_id')
        .select(['y.id', 'y.qualified_name', 'y.kind', 'y.start_line', 'y.signature', 'f.path'])
        .where('y.file_id', 'in', fileIds.slice(i, i + 500))
        .execute()),
    );
  const ids = new Set(symbols.map((symbol) => symbol.id));
  const edges: { from_id: string; to_id: string; count: number; from_type: string }[] = [];
  const list = [...ids];
  for (let i = 0; i < list.length; i += 500)
    edges.push(
      ...(await db
        .selectFrom('knowledge_edges')
        .select(['from_id', 'to_id', 'count', 'from_type'])
        .where('knowledge_base_id', '=', baseId)
        .where('to_type', '=', 'symbol')
        .where('confidence', '>', 0)
        .where('to_id', 'in', list.slice(i, i + 500))
        .execute()),
    );
  // References from outside the system make a symbol a place others enter by: they personalize the walk.
  const personal = new Map<string, number>();
  for (const edge of edges)
    if (!ids.has(edge.from_id)) personal.set(edge.to_id, (personal.get(edge.to_id) ?? 0) + edge.count);
  const inner = edges
    .filter((edge) => ids.has(edge.from_id))
    .map((edge) => ({ from: edge.from_id, to: edge.to_id, weight: edge.count }));
  const rank = pageRank(list, inner, personal);
  return symbols
    .filter((symbol) => !NOT_ENTRY.includes(symbol.kind))
    .map((symbol) => ({
      id: symbol.id,
      qualifiedName: symbol.qualified_name,
      kind: symbol.kind,
      path: symbol.path,
      line: symbol.start_line,
      signature: symbol.signature,
      score: rank.get(symbol.id) ?? 0,
    }))
    .sort((a, b) => b.score - a.score || a.qualifiedName.localeCompare(b.qualifiedName));
}

export interface Touching {
  readonly key: string;
  /** Edges from that system's files into this one (imports and resolved references). */
  readonly edges: number;
  readonly examples: readonly string[];
}

/**
 * The systems reaching INTO `fileIds` (their importers' and callers' home systems, `fileIds` themselves left out) and
 * the systems they reach OUT to, each with its edge count and a few example paths.
 */
export async function touchingSystems(
  db: KnowledgeDb,
  baseId: string,
  fileIds: readonly string[],
): Promise<{ readonly into: readonly Touching[]; readonly outOf: readonly Touching[] }> {
  const inside = new Set(fileIds);
  if (inside.size === 0) return { into: [], outOf: [] };
  const batches = <T>(ids: readonly T[]) =>
    Array.from({ length: Math.ceil(ids.length / 500) }, (_, i) => ids.slice(i * 500, i * 500 + 500));
  const KINDS = ['imports', 'calls', 'references', 'extends', 'implements'] as const;
  // The system's own symbols, then only the edges that start or end on it (never the whole base's edges).
  const ownSymbols = new Map<string, string>();
  for (const batch of batches([...inside]))
    for (const row of await db
      .selectFrom('knowledge_symbols')
      .select(['id', 'file_id'])
      .where('file_id', 'in', batch)
      .execute())
      ownSymbols.set(row.id, row.file_id);
  const ends = [...inside, ...ownSymbols.keys()];
  const edges: { from_type: string; from_id: string; to_type: string; to_id: string; count: number }[] = [];
  for (const batch of batches(ends)) {
    const base = () =>
      db
        .selectFrom('knowledge_edges')
        .select(['from_type', 'from_id', 'to_type', 'to_id', 'count'])
        .where('knowledge_base_id', '=', baseId)
        .where('confidence', '>', 0)
        .where('kind', 'in', KINDS)
        .where('to_type', 'in', ['file', 'symbol']);
    edges.push(...(await base().where('to_id', 'in', batch).execute()));
    edges.push(...(await base().where('from_id', 'in', batch).execute()));
  }
  const otherSymbols = [
    ...new Set(
      edges
        .flatMap((edge) => [
          edge.from_type === 'symbol' ? edge.from_id : null,
          edge.to_type === 'symbol' ? edge.to_id : null,
        ])
        .filter((id): id is string => id !== null && !ownSymbols.has(id)),
    ),
  ];
  const symbolFiles = new Map(ownSymbols);
  for (const batch of batches(otherSymbols))
    for (const row of await db
      .selectFrom('knowledge_symbols')
      .select(['id', 'file_id'])
      .where('id', 'in', batch)
      .execute())
      symbolFiles.set(row.id, row.file_id);
  const fileOf = (type: string, id: string) => (type === 'file' ? id : symbolFiles.get(id));
  const others = [
    ...new Set(
      edges
        .flatMap((edge) => [fileOf(edge.from_type, edge.from_id), fileOf(edge.to_type, edge.to_id)])
        .filter((id): id is string => id !== undefined && !inside.has(id)),
    ),
  ];
  const homes = new Map<string, string>();
  const paths = new Map<string, string>();
  for (const batch of batches(others)) {
    for (const row of await db
      .selectFrom('knowledge_item_systems as a')
      .innerJoin('knowledge_systems as s', 's.id', 'a.system_id')
      .select(['a.item_id', 's.key'])
      .where('a.item_type', '=', 'file')
      .where('a.role', '=', 'home')
      .where('a.confidence', '>', 0)
      .where('a.item_id', 'in', batch)
      .execute())
      homes.set(row.item_id, row.key);
    for (const row of await db.selectFrom('knowledge_files').select(['id', 'path']).where('id', 'in', batch).execute())
      paths.set(row.id, row.path);
  }
  const tally = (map: Map<string, { edges: number; examples: Set<string> }>, file: string, count: number) => {
    const key = homes.get(file) ?? '(no system)';
    const entry = map.get(key) ?? { edges: 0, examples: new Set<string>() };
    entry.edges += count;
    const path = paths.get(file);
    if (path !== undefined && entry.examples.size < 3) entry.examples.add(path);
    map.set(key, entry);
  };
  const into = new Map<string, { edges: number; examples: Set<string> }>();
  const outOf = new Map<string, { edges: number; examples: Set<string> }>();
  const seen = new Set<string>();
  for (const edge of edges) {
    const id = `${edge.from_type}|${edge.from_id}|${edge.to_type}|${edge.to_id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const from = fileOf(edge.from_type, edge.from_id);
    const to = fileOf(edge.to_type, edge.to_id);
    if (from === undefined || to === undefined) continue;
    if (inside.has(to) && !inside.has(from)) tally(into, from, edge.count);
    if (inside.has(from) && !inside.has(to)) tally(outOf, to, edge.count);
  }
  const view = (map: Map<string, { edges: number; examples: Set<string> }>) =>
    [...map]
      .map(([key, value]) => ({ key, edges: value.edges, examples: [...value.examples] }))
      .sort((a, b) => b.edges - a.edges || a.key.localeCompare(b.key));
  return { into: view(into), outOf: view(outOf) };
}

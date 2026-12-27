/**
 * Fused candidates as hits (docs/architecture/knowledge-index.md › Search): each chunk's row read once; chunks of the
 * same file that touch (adjacent positions or line ranges) and are both among the top are merged into one hit with
 * their lines joined; each snippet is cut at MAX_SNIPPET_CHARS and the answer at MAX_TOTAL_CHARS, the cut marked.
 */
import { sql } from 'kysely';
import type { KnowledgeFileKind, KnowledgeIndexHit, SymbolKind } from '../../../../src/api/contract/index.ts';
import type { KnowledgeDb } from '../repo.ts';

export const MAX_SNIPPET_CHARS = 2_000;
export const MAX_TOTAL_CHARS = 12_000;

export interface ChunkRow {
  readonly rowid_: number;
  readonly id: string;
  readonly base_id: string;
  readonly file_id: string | null;
  readonly position: number;
  readonly start_line: number | null;
  readonly end_line: number | null;
  readonly heading_path: string | null;
  readonly display_text: string;
  readonly index_text: string;
  readonly content_hash: string;
  readonly path: string | null;
  readonly kind: KnowledgeFileKind | null;
  readonly document: string | null;
  readonly base: string;
  readonly symbol_name: string | null;
  readonly symbol_qname: string | null;
  readonly symbol_kind: SymbolKind | null;
}

export async function chunkRows(db: KnowledgeDb, rowids: readonly number[]): Promise<Map<number, ChunkRow>> {
  const out = new Map<number, ChunkRow>();
  for (let i = 0; i < rowids.length; i += 500) {
    const slice = rowids.slice(i, i + 500);
    if (slice.length === 0) continue;
    const rows = await sql<ChunkRow>`
      select c.rowid_, c.id, c.knowledge_base_id as base_id, c.file_id, c.position, c.start_line, c.end_line, c.heading_path, c.display_text,
        c.index_text, c.content_hash, f.path, f.kind, d.name as document, b.name as base,
        s.name as symbol_name, s.qualified_name as symbol_qname, s.kind as symbol_kind
      from knowledge_index_chunks c
      join knowledge_bases b on b.id = c.knowledge_base_id
      left join knowledge_files f on f.id = c.file_id
      left join knowledge_documents d on d.id = c.document_id
      left join knowledge_symbols s on s.id = c.symbol_id
      where c.rowid_ in (${sql.join(slice.map((id) => sql`${id}`))})`.execute(db);
    for (const row of rows.rows) out.set(row.rowid_, row);
  }
  return out;
}

export interface Ranked {
  readonly row: ChunkRow;
  readonly score: number;
  readonly why: readonly string[];
}

interface Building {
  readonly first: ChunkRow;
  parts: ChunkRow[];
  score: number;
  why: string[];
}

const touches = (a: ChunkRow, b: ChunkRow): boolean => {
  if (a.file_id === null || a.file_id !== b.file_id) return false;
  if (Math.abs(a.position - b.position) === 1) return true;
  if (a.start_line === null || a.end_line === null || b.start_line === null || b.end_line === null) return false;
  return a.end_line + 1 >= b.start_line && b.end_line + 1 >= a.start_line;
};

/** Hits in rank order with adjacent chunks merged, then bounded. `systemsOf`: each file's systems. */
export function toHits(
  ranked: readonly Ranked[],
  limit: number,
  systemsOf: ReadonlyMap<string, readonly { readonly key: string; readonly role: 'home' | 'touches' }[]>,
): { readonly hits: KnowledgeIndexHit[]; readonly truncated: boolean } {
  const building: Building[] = [];
  for (const entry of ranked) {
    const into = building.find((hit) => hit.parts.some((part) => touches(part, entry.row)));
    if (into !== undefined) {
      into.parts.push(entry.row);
      into.why.push(...entry.why.filter((reason) => !into.why.includes(reason)));
      continue;
    }
    if (building.length >= limit) continue;
    building.push({ first: entry.row, parts: [entry.row], score: entry.score, why: [...entry.why] });
  }
  let total = 0;
  let truncated = ranked.length > 0 && building.length >= limit && ranked.length > building.length;
  const hits: KnowledgeIndexHit[] = [];
  for (const hit of building) {
    const parts = [...hit.parts].sort((a, b) => a.position - b.position);
    const text = parts.map((part) => part.display_text).join('\n');
    const room = Math.min(MAX_SNIPPET_CHARS, MAX_TOTAL_CHARS - total);
    if (room <= 0) {
      truncated = true;
      break;
    }
    const snippet = text.length > room ? `${text.slice(0, room)}…` : text;
    if (snippet !== text) truncated = true;
    total += Math.min(text.length, room);
    const first = parts[0] ?? hit.first;
    const last = parts[parts.length - 1] ?? hit.first;
    const symbolRow = parts.find((part) => part.symbol_name !== null) ?? null;
    hits.push({
      chunkId: hit.first.id,
      base: hit.first.base,
      path: hit.first.path,
      document: hit.first.document,
      startLine: first.start_line,
      endLine: last.end_line,
      symbol:
        symbolRow?.symbol_name == null
          ? null
          : {
              name: symbolRow.symbol_name,
              qualifiedName: symbolRow.symbol_qname ?? symbolRow.symbol_name,
              kind: symbolRow.symbol_kind ?? 'other',
            },
      headingPath: hit.first.heading_path,
      kind: hit.first.kind ?? 'doc',
      systems: hit.first.file_id === null ? [] : (systemsOf.get(hit.first.file_id) ?? []),
      snippet,
      score: hit.score,
      why: hit.why,
    });
  }
  return { hits, truncated };
}

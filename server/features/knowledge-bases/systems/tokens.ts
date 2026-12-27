/**
 * The system keys of files for their FTS `systems` column and chunk headers (design § 5.2): every system a file holds
 * at SCOPE_MIN_CONFIDENCE or above, and every ancestor of each, so `systems:sys_server` finds launchsite's files (a
 * scope is a subtree). An ignored system has none. The index turns each key into its token (`sys_<key>`).
 */
import type { KnowledgeDb } from '../repo.ts';
import type { Assignment, TagSystem } from './tag.ts';

/** An assignment counts toward a scope (and a system's counts) at this confidence or above (design § 7.4). */
export const SCOPE_MIN_CONFIDENCE = 0.5;

/** The base's systems as tagging reads them (rules expanded by ./tag.ts). */
export async function tagSystemsOf(db: KnowledgeDb, baseId: string): Promise<TagSystem[]> {
  const rows = await db
    .selectFrom('knowledge_systems')
    .selectAll()
    .where('knowledge_base_id', '=', baseId)
    .orderBy('key')
    .execute();
  const rules =
    rows.length === 0
      ? []
      : await db
          .selectFrom('knowledge_system_rules')
          .selectAll()
          .where(
            'system_id',
            'in',
            rows.map((row) => row.id),
          )
          .execute();
  return rows.map((row) => ({
    id: row.id,
    key: row.key,
    name: row.name,
    status: row.status,
    parentId: row.parent_id,
    aliases: (() => {
      try {
        const parsed: unknown = JSON.parse(row.aliases_json);
        return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : [];
      } catch {
        return [];
      }
    })(),
    rules: rules.filter((rule) => rule.system_id === row.id),
  }));
}

/** Every token a file carries: its systems at SCOPE_MIN_CONFIDENCE or above, and their ancestors (a scope's subtree). */
export function keysByFile(
  assignments: readonly Pick<Assignment, 'itemType' | 'itemId' | 'systemId' | 'confidence'>[],
  systems: readonly TagSystem[],
): Map<string, readonly string[]> {
  const byId = new Map(systems.map((system) => [system.id, system]));
  const out = new Map<string, Set<string>>();
  for (const row of assignments) {
    if (row.itemType !== 'file' || row.confidence < SCOPE_MIN_CONFIDENCE) continue;
    const set = out.get(row.itemId) ?? new Set<string>();
    let current = byId.get(row.systemId);
    const seen = new Set<string>();
    while (current !== undefined && !seen.has(current.id)) {
      seen.add(current.id);
      if (current.status !== 'ignored') set.add(current.key);
      current = current.parentId === null ? undefined : byId.get(current.parentId);
    }
    out.set(row.itemId, set);
  }
  return new Map([...out].map(([id, set]) => [id, [...set].sort()]));
}

/** The system keys of one file now (the index writer calls it through ../systems-hook.ts when it writes the file). */
export async function fileKeys(db: KnowledgeDb, baseId: string, fileId: string): Promise<readonly string[]> {
  const systems = await tagSystemsOf(db, baseId);
  const rows = await db
    .selectFrom('knowledge_item_systems')
    .select(['item_type', 'item_id', 'system_id', 'confidence'])
    .where('item_type', '=', 'file')
    .where('item_id', '=', fileId)
    .execute();
  return (
    keysByFile(
      rows.map((row) => ({
        itemType: 'file' as const,
        itemId: row.item_id,
        systemId: row.system_id,
        confidence: row.confidence,
      })),
      systems,
    ).get(fileId) ?? []
  );
}

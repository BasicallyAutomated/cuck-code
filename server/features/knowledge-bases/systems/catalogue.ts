/**
 * A project index's systems catalogue (`knowledge_systems`, `knowledge_system_rules`; design § 7): the contract views,
 * recording what detection found, a person's edits, and resolving a name a tool or the panel gives.
 *
 * Detection never undoes a person (the Areas rule): a system that already exists keeps its status, name, kind,
 * parent and aliases; its detected rules are refreshed only while no rule of it is a person's (a person who edited
 * the rules owns them). A key detection proposes that an existing system holds as an ALIAS (a person merged it) is
 * that system, never a new one. Deleting a system a detector still finds lets it come back as a suggestion: Ignore
 * keeps it away for good.
 */
import { randomUUID } from 'node:crypto';
import { sql, type Selectable } from 'kysely';
import type {
  KnowledgeItemSystems,
  KnowledgeSystem,
  KnowledgeSystemInput,
  KnowledgeSystemStatus,
} from '../../../../src/api/contract/knowledge-index.ts';
import { conflict, notFound, validation } from '../../../core/errors.ts';
import { yieldToEventLoop } from '../../../core/jobs/yield.ts';
import { isUuid } from '../../../core/ids.ts';
import type { KnowledgeDb, KnowledgeTables } from '../repo.ts';
import type { SystemCandidate } from './detect.ts';
import { rewriteFtsSystems } from './fts.ts';
import { fileKeys, SCOPE_MIN_CONFIDENCE } from './tokens.ts';
import { joinKey, normalizeKey, systemToken } from './rules.ts';

type SystemRow = Selectable<KnowledgeTables['knowledge_systems']>;
type RuleRow = KnowledgeTables['knowledge_system_rules'];

export { SCOPE_MIN_CONFIDENCE } from './tokens.ts';
const MAX_ALIASES = 32;
const MAX_RULES = 64;

export interface IndexBase {
  readonly id: string;
  readonly orgId: string;
}

const aliasesOf = (row: SystemRow): string[] => {
  try {
    const parsed: unknown = JSON.parse(row.aliases_json);
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : [];
  } catch {
    return [];
  }
};

export async function systemRowsOf(db: KnowledgeDb, baseId: string): Promise<readonly SystemRow[]> {
  return db
    .selectFrom('knowledge_systems')
    .selectAll()
    .where('knowledge_base_id', '=', baseId)
    .orderBy('key')
    .execute();
}

async function rulesOf(db: KnowledgeDb, systemIds: readonly string[]): Promise<readonly RuleRow[]> {
  if (systemIds.length === 0) return [];
  const out: RuleRow[] = [];
  for (let i = 0; i < systemIds.length; i += 500) {
    out.push(
      ...(await db
        .selectFrom('knowledge_system_rules')
        .selectAll()
        .where('system_id', 'in', systemIds.slice(i, i + 500))
        .orderBy('created_at')
        .orderBy('pattern')
        .execute()),
    );
  }
  return out;
}

/**
 * Writes each system's files, symbols and chunks (an assignment at SCOPE_MIN_CONFIDENCE or above), system by system
 * over the assignments' (system, type, item) index with a turn of the event loop between systems: a request reads
 * them from the rows (`view`), never counts them (counted per list, AutoHUB's systems held the engine for 5.7 s).
 * Run after every tagging (./jobs.ts › tagBase), which every catalogue edit queues.
 */
export async function refreshSystemCounts(db: KnowledgeDb, baseId: string): Promise<void> {
  const systems = await db
    .selectFrom('knowledge_systems')
    .select('id')
    .where('knowledge_base_id', '=', baseId)
    .execute();
  for (const { id } of systems) {
    const files = sql`select item_id from knowledge_item_systems
      where system_id = ${id} and item_type = 'file' and confidence >= ${SCOPE_MIN_CONFIDENCE}`;
    const row = (
      await sql<{ files: number; symbols: number; chunks: number }>`select
          (select count(distinct item_id) from knowledge_item_systems
            where system_id = ${id} and item_type = 'file' and confidence >= ${SCOPE_MIN_CONFIDENCE}) as files,
          (select count(*) from knowledge_symbols where file_id in (${files})) as symbols,
          (select count(*) from knowledge_index_chunks where file_id in (${files})) as chunks`.execute(db)
    ).rows[0];
    await db
      .updateTable('knowledge_systems')
      .set({ files_count: row?.files ?? 0, symbols_count: row?.symbols ?? 0, chunks_count: row?.chunks ?? 0 })
      .where('id', '=', id)
      .execute();
    await yieldToEventLoop();
  }
}

function view(row: SystemRow, rules: readonly RuleRow[]): KnowledgeSystem {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    kind: row.kind,
    parentId: row.parent_id,
    areaId: row.area_id,
    status: row.status,
    source: row.source,
    aliases: aliasesOf(row),
    rules: rules
      .filter((rule) => rule.system_id === row.id)
      .map((rule) => ({ id: rule.id, kind: rule.kind, pattern: rule.pattern, role: rule.role, source: rule.source })),
    counts: { files: row.files_count, symbols: row.symbols_count, chunks: row.chunks_count },
  };
}

/** Every system of the base, sorted by key, with its rules and counts. */
export async function systemsOf(db: KnowledgeDb, baseId: string): Promise<KnowledgeSystem[]> {
  const rows = await systemRowsOf(db, baseId);
  const rules = await rulesOf(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => view(row, rules));
}

export async function systemOf(db: KnowledgeDb, baseId: string, systemId: string): Promise<KnowledgeSystem> {
  const row = await systemRowOr404(db, baseId, systemId);
  return view(row, await rulesOf(db, [row.id]));
}

async function systemRowOr404(db: KnowledgeDb, baseId: string, systemId: string): Promise<SystemRow> {
  if (!isUuid(systemId)) throw notFound('The system');
  const row = await db
    .selectFrom('knowledge_systems')
    .selectAll()
    .where('knowledge_base_id', '=', baseId)
    .where('id', '=', systemId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The system');
  return row;
}

/** Records what detection found (new systems as suggestions; existing ones keep a person's decisions): how many new. */
export async function recordDetected(
  db: KnowledgeDb,
  base: IndexBase,
  candidates: readonly SystemCandidate[],
  now: Date,
): Promise<number> {
  const existing = await systemRowsOf(db, base.id);
  const byKey = new Map(existing.map((row) => [row.key, row]));
  const byAlias = new Map<string, SystemRow>();
  for (const row of existing) for (const alias of aliasesOf(row)) byAlias.set(joinKey(alias), row);
  // A candidate whose key reads like an existing key to the word index (`plugin:x` / `plugin-x`) is that system.
  const byToken = new Map(existing.map((row) => [systemToken(row.key), row]));
  const createdByToken = new Map<string, string>();
  const refreshed = new Set<string>();
  const rules = await rulesOf(
    db,
    existing.map((row) => row.id),
  );
  const personOwned = new Set(rules.filter((rule) => rule.source === 'person').map((rule) => rule.system_id));
  const idOfKey = new Map(existing.map((row) => [row.key, row.id]));
  let added = 0;
  for (const candidate of candidates) {
    const known =
      byKey.get(candidate.key) ?? byAlias.get(joinKey(candidate.key)) ?? byToken.get(systemToken(candidate.key));
    if (known === undefined) {
      const twin = createdByToken.get(systemToken(candidate.key));
      if (twin !== undefined) {
        idOfKey.set(candidate.key, twin);
        await writeRules(db, twin, candidate.rules, 'detected', now);
        continue;
      }
      const id = randomUUID();
      await db
        .insertInto('knowledge_systems')
        .values({
          id,
          knowledge_base_id: base.id,
          org_id: base.orgId,
          key: candidate.key,
          name: candidate.name.slice(0, 200) || candidate.key,
          description: candidate.description.slice(0, 2000),
          kind: candidate.kind,
          parent_id: null,
          area_id: candidate.areaId,
          status: candidate.status,
          source: candidate.source,
          aliases_json: JSON.stringify(candidate.aliases.slice(0, MAX_ALIASES)),
          created_at: now,
          updated_at: now,
        })
        .execute();
      idOfKey.set(candidate.key, id);
      createdByToken.set(systemToken(candidate.key), id);
      await writeRules(db, id, candidate.rules, 'detected', now);
      added += 1;
      continue;
    }
    idOfKey.set(candidate.key, known.id);
    if (personOwned.has(known.id)) continue;
    // Detected rules follow the tree; the system's own fields stay as they are (a person may have changed them).
    // Two candidates joining one system both keep their rules: the old ones go once.
    if (!refreshed.has(known.id))
      await db
        .deleteFrom('knowledge_system_rules')
        .where('system_id', '=', known.id)
        .where('source', '=', 'detected')
        .execute();
    refreshed.add(known.id);
    await writeRules(db, known.id, candidate.rules, 'detected', now);
    if (known.area_id === null && candidate.areaId !== null)
      await db.updateTable('knowledge_systems').set({ area_id: candidate.areaId }).where('id', '=', known.id).execute();
  }
  // Parents of new systems (an existing system keeps the parent it has).
  const fresh = new Set(existing.map((row) => row.id));
  for (const candidate of candidates) {
    const id = idOfKey.get(candidate.key);
    const parentId = candidate.parentKey === null ? undefined : idOfKey.get(candidate.parentKey);
    if (id === undefined || parentId === undefined || fresh.has(id) || parentId === id) continue;
    await db.updateTable('knowledge_systems').set({ parent_id: parentId }).where('id', '=', id).execute();
  }
  return added;
}

async function writeRules(
  db: KnowledgeDb,
  systemId: string,
  rules: readonly { readonly kind: RuleRow['kind']; readonly pattern: string; readonly role: RuleRow['role'] }[],
  source: RuleRow['source'],
  now: Date,
): Promise<void> {
  const unique = new Map(rules.map((rule) => [`${rule.kind}|${rule.role}|${rule.pattern}`, rule]));
  if (unique.size === 0) return;
  await db
    .insertInto('knowledge_system_rules')
    .values(
      [...unique.values()].map((rule) => ({
        id: randomUUID(),
        system_id: systemId,
        kind: rule.kind,
        pattern: rule.pattern,
        role: rule.role,
        source,
        created_at: now,
      })),
    )
    .execute();
}

function checkInput(input: KnowledgeSystemInput): KnowledgeSystemInput {
  const key = normalizeKey(input.key);
  if (key === '' || key !== input.key)
    throw validation('A key is lower case: letters, digits, `-`, `.` and `:` (1–80).');
  const name = input.name.trim();
  if (name === '' || name.length > 200) throw validation('A name is 1 to 200 characters.');
  if (input.description.length > 2000) throw validation('A description is at most 2000 characters.');
  if (input.aliases.length > MAX_ALIASES) throw validation(`At most ${String(MAX_ALIASES)} aliases.`);
  if (input.rules.length > MAX_RULES) throw validation(`At most ${String(MAX_RULES)} rules.`);
  for (const rule of input.rules) {
    const pattern = rule.pattern.trim();
    if (pattern === '' || pattern.length > 400 || pattern.startsWith('/') || pattern.split('/').includes('..'))
      throw validation('A rule is a root-relative pattern (no leading `/`, no `..`).');
  }
  return {
    ...input,
    key,
    name,
    aliases: [...new Set(input.aliases.map(normalizeKey).filter((alias) => alias !== '' && alias !== key))],
  };
}

async function checkParent(db: KnowledgeDb, baseId: string, systemId: string | null, parentId: string | null) {
  if (parentId === null) return;
  let current: string | null = (await systemRowOr404(db, baseId, parentId)).id;
  const seen = new Set<string>();
  while (current !== null && !seen.has(current)) {
    if (current === systemId) throw validation('A system cannot sit inside itself.');
    seen.add(current);
    current =
      (await db.selectFrom('knowledge_systems').select('parent_id').where('id', '=', current).executeTakeFirst())
        ?.parent_id ?? null;
  }
}

/** A person's version of a system (`new` creates one, confirmed): its rules become the person's. */
export async function saveSystem(
  db: KnowledgeDb,
  base: IndexBase,
  systemId: string,
  given: KnowledgeSystemInput,
  now: Date,
): Promise<KnowledgeSystem> {
  const input = checkInput(given);
  const creating = systemId === 'new';
  const existing = creating ? null : await systemRowOr404(db, base.id, systemId);
  const clash = await db
    .selectFrom('knowledge_systems')
    .select('id')
    .where('knowledge_base_id', '=', base.id)
    .where('key', '=', input.key)
    .executeTakeFirst();
  if (clash !== undefined && clash.id !== existing?.id)
    throw conflict(`Another system already has the key ${input.key}.`);
  // Keys differing only in `-`, `.` or `:` share one word-index token, and their scopes would merge.
  const sameToken = (await systemRowsOf(db, base.id)).find(
    (row) => row.id !== existing?.id && systemToken(row.key) === systemToken(input.key),
  );
  if (sameToken !== undefined)
    throw conflict(`The key ${input.key} reads the same as ${sameToken.key} to the search; pick another.`);
  const id = existing?.id ?? randomUUID();
  await checkParent(db, base.id, existing?.id ?? null, input.parentId);
  const fields = {
    key: input.key,
    name: input.name,
    description: input.description.trim(),
    kind: input.kind,
    parent_id: input.parentId,
    aliases_json: JSON.stringify(input.aliases),
    updated_at: now,
  };
  if (existing === null)
    await db
      .insertInto('knowledge_systems')
      .values({
        id,
        knowledge_base_id: base.id,
        org_id: base.orgId,
        area_id: null,
        status: 'confirmed',
        source: 'person',
        created_at: now,
        ...fields,
      })
      .execute();
  else await db.updateTable('knowledge_systems').set(fields).where('id', '=', id).execute();
  await db.deleteFrom('knowledge_system_rules').where('system_id', '=', id).execute();
  await writeRules(db, id, input.rules, 'person', now);
  return systemOf(db, base.id, id);
}

export async function setSystemStatus(
  db: KnowledgeDb,
  baseId: string,
  systemId: string,
  status: KnowledgeSystemStatus,
  now: Date,
): Promise<KnowledgeSystem> {
  const row = await systemRowOr404(db, baseId, systemId);
  await db.updateTable('knowledge_systems').set({ status, updated_at: now }).where('id', '=', row.id).execute();
  return systemOf(db, baseId, row.id);
}

/** Folds `from` into `into`: their rules, aliases (and keys), children and a person's assignments move; they go. */
export async function mergeSystems(
  db: KnowledgeDb,
  baseId: string,
  intoId: string,
  fromIds: readonly string[],
  now: Date,
): Promise<KnowledgeSystem> {
  const into = await systemRowOr404(db, baseId, intoId);
  const from = await Promise.all([...new Set(fromIds)].map((id) => systemRowOr404(db, baseId, id)));
  if (from.some((row) => row.id === into.id)) throw validation('A system cannot be merged into itself.');
  if (from.length === 0) throw validation('Name at least one system to merge.');
  const aliases = new Set(aliasesOf(into));
  for (const row of from) {
    aliases.add(row.key);
    for (const alias of aliasesOf(row)) aliases.add(alias);
  }
  aliases.delete(into.key);
  const ids = from.map((row) => row.id);
  await db.updateTable('knowledge_system_rules').set({ system_id: into.id }).where('system_id', 'in', ids).execute();
  await db
    .updateTable('knowledge_systems')
    .set({ parent_id: into.id })
    .where('knowledge_base_id', '=', baseId)
    .where('parent_id', 'in', ids)
    .execute();
  // A person's assignments follow (the automatic ones are recomputed by the next tagging).
  const person = await db
    .selectFrom('knowledge_item_systems')
    .selectAll()
    .where('system_id', 'in', ids)
    .where('source', '=', 'person')
    .execute();
  // A removal (a tombstone) from a merged system does not take the item out of `into` when `into` already holds it.
  const held = new Set(
    (
      await db
        .selectFrom('knowledge_item_systems')
        .select(['item_type', 'item_id'])
        .where('system_id', '=', into.id)
        .where('confidence', '>', 0)
        .execute()
    ).map((row) => `${row.item_type}:${row.item_id}`),
  );
  for (const row of person) {
    if (row.confidence === 0 && held.has(`${row.item_type}:${row.item_id}`)) continue;
    await db
      .insertInto('knowledge_item_systems')
      .values({ ...row, system_id: into.id })
      .onConflict((c) => c.columns(['item_type', 'item_id', 'system_id', 'source']).doNothing())
      .execute();
  }
  await db.deleteFrom('knowledge_systems').where('id', 'in', ids).execute();
  await db
    .updateTable('knowledge_systems')
    .set({ aliases_json: JSON.stringify([...aliases].slice(0, MAX_ALIASES)), status: 'confirmed', updated_at: now })
    .where('id', '=', into.id)
    .execute();
  return systemOf(db, baseId, into.id);
}

export async function deleteSystem(
  db: KnowledgeDb,
  baseId: string,
  systemId: string,
): Promise<{ readonly id: string }> {
  const row = await systemRowOr404(db, baseId, systemId);
  await db.updateTable('knowledge_systems').set({ parent_id: row.parent_id }).where('parent_id', '=', row.id).execute();
  await db.deleteFrom('knowledge_systems').where('id', '=', row.id).execute();
  return { id: row.id };
}

/** What a system scope names resolved: keys and ids found, and the words for each name that matched nothing. */
export interface ResolvedNames {
  readonly keys: readonly string[];
  readonly systemIds: readonly string[];
  readonly note: string | null;
}

/** The edit distance of two short strings (for "did you mean"). */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0] ?? 0;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j] ?? 0;
      row[j] = Math.min((row[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length] ?? 0;
}

/** Resolves keys, aliases or names (an ignored system is never a scope); each miss says what it found instead. */
export async function resolveSystemNames(
  db: KnowledgeDb,
  baseId: string,
  names: readonly string[],
): Promise<ResolvedNames> {
  const rows = (await systemRowsOf(db, baseId)).filter((row) => row.status !== 'ignored');
  const keys: string[] = [];
  const ids: string[] = [];
  const misses: string[] = [];
  for (const raw of names) {
    const wanted = joinKey(raw);
    const found =
      rows.find((row) => row.key === raw.toLowerCase()) ??
      rows.find((row) => joinKey(row.key) === wanted || joinKey(row.key.replace(/^plugin:/, '')) === wanted) ??
      rows.find((row) => aliasesOf(row).some((alias) => joinKey(alias) === wanted) || joinKey(row.name) === wanted);
    if (found !== undefined) {
      if (!ids.includes(found.id)) {
        ids.push(found.id);
        keys.push(found.key);
      }
      continue;
    }
    const near = rows
      .flatMap((row) => [row.key, ...aliasesOf(row)].map((name) => ({ row, d: distance(joinKey(name), wanted) })))
      .filter((entry) => entry.d <= Math.max(2, Math.floor(wanted.length / 3)) || entry.row.key.includes(wanted))
      .sort((a, b) => a.d - b.d)[0];
    misses.push(
      near === undefined
        ? `\`${raw}\`: no such system in this project`
        : `\`${raw}\`: no such system; did you mean \`${near.row.key}\`?`,
    );
  }
  return {
    keys,
    systemIds: ids,
    note:
      misses.length === 0
        ? null
        : `systems ${misses.join('; ')}${rows.length === 0 ? ' (this project has no systems yet)' : ''}`,
  };
}

/** The ids of `systemIds` and every system below them (an ignored one included: it holds no scope of its own). */
export async function withDescendants(
  db: KnowledgeDb,
  baseId: string,
  systemIds: readonly string[],
): Promise<string[]> {
  const rows = await db
    .selectFrom('knowledge_systems')
    .select(['id', 'parent_id', 'status'])
    .where('knowledge_base_id', '=', baseId)
    .execute();
  const children = new Map<string, string[]>();
  // An ignored child is walked through (its files' FTS tokens still carry its ancestors' keys: ./tokens.ts): a scope
  // means the same set of files to the word index and to the other lists.
  for (const row of rows) {
    if (row.parent_id === null) continue;
    const list = children.get(row.parent_id) ?? [];
    list.push(row.id);
    children.set(row.parent_id, list);
  }
  const out = new Set<string>();
  const queue = [...systemIds];
  while (queue.length > 0) {
    const id = queue.shift();
    if (id === undefined || out.has(id)) continue;
    out.add(id);
    queue.push(...(children.get(id) ?? []));
  }
  return [...out];
}

async function fileOr404(db: KnowledgeDb, baseId: string, path: string) {
  const file = await db
    .selectFrom('knowledge_files')
    .select(['id', 'path'])
    .where('knowledge_base_id', '=', baseId)
    .where('path', '=', path)
    .executeTakeFirst();
  if (file === undefined) throw notFound('The file');
  return file;
}

/** The systems a file belongs to, best first (a tombstone is not listed: it is the absence a person chose). */
export async function itemSystemsOf(db: KnowledgeDb, baseId: string, path: string): Promise<KnowledgeItemSystems> {
  const file = await fileOr404(db, baseId, path);
  const rows = await db
    .selectFrom('knowledge_item_systems as a')
    .innerJoin('knowledge_systems as s', 's.id', 'a.system_id')
    .select(['s.key', 'a.role', 'a.source', 'a.confidence', 'a.evidence'])
    .where('a.item_type', '=', 'file')
    .where('a.item_id', '=', file.id)
    .where('a.confidence', '>', 0)
    .execute();
  const best = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const known = best.get(row.key);
    if (known === undefined || (row.role === 'home' && known.role !== 'home') || row.confidence > known.confidence)
      best.set(row.key, row);
  }
  return {
    path: file.path,
    systems: [...best.values()]
      .sort((a, b) =>
        a.role !== b.role ? (a.role === 'home' ? -1 : 1) : b.confidence - a.confidence || a.key.localeCompare(b.key),
      )
      .map((row) => ({
        key: row.key,
        role: row.role,
        source: row.source,
        confidence: row.confidence,
        evidence: row.evidence,
      })),
  };
}

/** A person adds systems to a file (confidence 1) or removes them (a tombstone automatic tagging never overrides). */
export async function setItemSystems(
  db: KnowledgeDb,
  baseId: string,
  path: string,
  add: readonly string[],
  remove: readonly string[],
): Promise<KnowledgeItemSystems> {
  const file = await fileOr404(db, baseId, path);
  const resolvedAdd = await resolveSystemNames(db, baseId, add);
  const resolvedRemove = await resolveSystemNames(db, baseId, remove);
  if (resolvedAdd.note !== null || resolvedRemove.note !== null)
    throw validation(resolvedAdd.note ?? resolvedRemove.note ?? 'Unknown system.');
  const hasHome = await db
    .selectFrom('knowledge_item_systems')
    .select('system_id')
    .where('item_type', '=', 'file')
    .where('item_id', '=', file.id)
    .where('role', '=', 'home')
    .where('confidence', '>', 0)
    .executeTakeFirst();
  for (const systemId of resolvedRemove.systemIds) {
    await db
      .deleteFrom('knowledge_item_systems')
      .where('item_type', '=', 'file')
      .where('item_id', '=', file.id)
      .where('system_id', '=', systemId)
      .execute();
    await db
      .insertInto('knowledge_item_systems')
      .values({
        item_type: 'file',
        item_id: file.id,
        system_id: systemId,
        knowledge_base_id: baseId,
        role: 'touches',
        source: 'person',
        confidence: 0,
        evidence: 'removed by a person',
      })
      .execute();
  }
  for (const systemId of resolvedAdd.systemIds) {
    await db
      .deleteFrom('knowledge_item_systems')
      .where('item_type', '=', 'file')
      .where('item_id', '=', file.id)
      .where('system_id', '=', systemId)
      .where('source', '=', 'person')
      .execute();
    await db
      .insertInto('knowledge_item_systems')
      .values({
        item_type: 'file',
        item_id: file.id,
        system_id: systemId,
        knowledge_base_id: baseId,
        role: hasHome === undefined || hasHome.system_id === systemId ? 'home' : 'touches',
        source: 'person',
        confidence: 1,
        evidence: 'added by a person',
      })
      .execute();
  }
  // The file's chunks carry the change in their words at once (the next tagging keeps it).
  await rewriteFtsSystems(db, baseId, new Map([[file.id, await fileKeys(db, baseId, file.id)]]));
  return itemSystemsOf(db, baseId, file.path);
}

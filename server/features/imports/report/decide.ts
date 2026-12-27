/**
 * Reading the import report and deciding its sections (A2d.7). Only the import's starter reads or decides it, in the
 * request's own (row-level-security) transaction, and only while they may still change the project. A decision:
 *
 *  - `accepted`: every entry of the section, minus the ones left out and with the person's edits, goes where it
 *    belongs (./build.ts says where): documents into the project's knowledge, memories through the memory engine's
 *    `createMemory` (the normal pipeline: below the confidence threshold a memory waits in the review queue), the
 *    rest recorded. Hooks and MCP servers are only ever recorded.
 *  - `dropped`: nothing is written; dropping `secrets` deletes what the scan moved into the store.
 *
 * Replaying a decision (a request that failed half-way, retried) does the same again without doubling anything:
 * documents are rewritten whole, multi-entry files merge by entry id, and each memory is claimed once per project
 * and proposal (`code_import_memories`) in the same transaction that creates it.
 */
import type { Kysely } from 'kysely';
import { createMemory, provenanceFor, type Anchor } from '@cuckcode/memory';
import type { CodeImportReport, DecideCodeImportSectionRequest } from '../../../../src/api/contract/index.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import type { CoreTables } from '../../../core/db/database.ts';
import { conflict, HttpError, notFound, validation } from '../../../core/errors.ts';
import { isUuid } from '../../../core/ids.ts';
import type { AppServices } from '../../../core/module.ts';
import { openForCode } from '../../code/workspace.ts';
import { callerOf } from '../../memory/engine.ts';
import { engineFor } from '../../memory/engine-for.ts';
import { deleteForProject } from '../../project-secrets/service.ts';
import { importsDb, parsed, type ItemRow } from '../repo.ts';
import { reportView } from './build.ts';
import { mergeBlocks, writeInside, type Block } from './files.ts';
import type { SectionKey, StoredEntry, StoredReport } from './types.ts';

const TITLES: Readonly<Record<string, string>> = {
  'tasks.md': 'Proposed tasks (from the import)',
  'skills.md': 'Skills (converted by the import)',
  'roles.md': 'Subagent roles (converted by the import)',
  'hooks.md': 'Hooks and MCP servers to review (none is switched on)',
};

async function ownItem(
  db: Kysely<CoreTables>,
  principal: Pick<Principal, 'userId'>,
  importId: string,
  itemId: string,
): Promise<{ readonly item: ItemRow; readonly orgId: string | null }> {
  if (!isUuid(importId) || !isUuid(itemId)) throw notFound('The import');
  const row = await importsDb(db)
    .selectFrom('code_import_items as i')
    .innerJoin('code_imports as j', 'j.id', 'i.import_id')
    .selectAll('i')
    .select('j.org_id as job_org_id')
    .where('i.id', '=', itemId)
    .where('i.import_id', '=', importId)
    .where('j.created_by', '=', principal.userId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The import');
  const { job_org_id: orgId, ...item } = row;
  return { item, orgId };
}

function viewOf(item: ItemRow, report: StoredReport): CodeImportReport {
  return reportView(
    {
      importId: item.import_id,
      itemId: item.id,
      projectId: item.project_id,
      name: item.name,
      reimportOf: item.reimport_of,
    },
    item.analysis === null ? null : parsed(item.analysis),
    report,
  );
}

export async function getReport(
  db: Kysely<CoreTables>,
  principal: Pick<Principal, 'userId'>,
  importId: string,
  itemId: string,
): Promise<CodeImportReport> {
  const { item } = await ownItem(db, principal, importId, itemId);
  if (item.report === null) throw notFound('The report (the import has not finished its analysis)');
  return viewOf(item, parsed(item.report));
}

async function saveMemories(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  where: {
    readonly orgId: string | null;
    readonly projectId: string;
    readonly importId: string;
    readonly itemId: string;
  },
  entries: readonly (StoredEntry & { readonly body: string })[],
): Promise<void> {
  const orgId = where.orgId ?? principal.org?.id ?? null;
  if (orgId === null) throw validation('Memories belong to an organisation: pick one and accept again.');
  const caller = callerOf(principal, [where.projectId]);
  const deps = await engineFor(db, orgId, services, {});
  const idb = importsDb(db);
  for (const entry of entries) {
    if (entry.memory === null) continue;
    const taken = await idb
      .selectFrom('code_import_memories')
      .select('memory_id')
      .where('project_id', '=', where.projectId)
      .where('proposal_id', '=', entry.id)
      .executeTakeFirst();
    if (taken !== undefined) continue;
    const anchor: Anchor = entry.memory.personal
      ? { kind: 'person', id: principal.userId }
      : { kind: 'project', id: where.projectId };
    const memory = await createMemory(
      deps.host,
      caller,
      {
        anchor,
        kind: entry.memory.kind,
        categoryId: null,
        text: entry.body,
        provenance: provenanceFor(caller, `import:${where.itemId}`, 'file', entry.memory.confidence),
        toolName: null,
      },
      { kind: 'person', personId: principal.userId },
      { threshold: deps.reviewThreshold },
    );
    await idb
      .insertInto('code_import_memories')
      .values({ project_id: where.projectId, proposal_id: entry.id, import_id: where.importId, memory_id: memory.id })
      .execute();
    await deps.host.jobs.enqueue({ kind: 'embed', memoryId: memory.id }, { dedupeKey: `embed:${memory.id}` });
  }
}

async function writeFiles(dir: string, entries: readonly (StoredEntry & { readonly body: string })[]): Promise<void> {
  const byPath = new Map<string, (StoredEntry & { readonly body: string })[]>();
  for (const entry of entries) {
    if (entry.target.kind !== 'file') continue;
    const list = byPath.get(entry.target.path) ?? [];
    list.push(entry);
    byPath.set(entry.target.path, list);
  }
  for (const [relative, list] of byPath) {
    const base = relative.slice(relative.lastIndexOf('/') + 1);
    const title = TITLES[base];
    if (title === undefined) {
      await writeInside(dir, relative, list.map((entry) => entry.body).join('\n\n'));
      continue;
    }
    const blocks: Block[] = list.map((entry) => ({
      id: entry.id,
      text: [
        `## ${entry.title}`,
        '',
        entry.body,
        ...(entry.source === null ? [] : ['', `From \`${entry.source}\`.`]),
      ].join('\n'),
    }));
    await mergeBlocks(dir, relative, title, blocks);
  }
}

export async function decideSection(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  ids: { readonly importId: string; readonly itemId: string; readonly section: string },
  request: DecideCodeImportSectionRequest,
): Promise<CodeImportReport> {
  const { item, orgId } = await ownItem(db, principal, ids.importId, ids.itemId);
  if (item.report === null) throw notFound('The report (the import has not finished its analysis)');
  if (item.project_id === null) throw conflict('The project of this import is gone.');
  const report = parsed(item.report);
  const section = report.sections.find((entry) => entry.key === ids.section);
  if (section === undefined) throw notFound('The report section');
  if (section.decision !== 'pending') throw conflict(`The ${section.key} section was ${section.decision} already.`);
  const known = new Set(section.entries.map((entry) => entry.id));
  for (const id of [...(request.omit ?? []), ...(request.edits ?? []).map((edit) => edit.id)]) {
    if (!known.has(id)) throw validation(`The ${section.key} section has no entry ${id}.`);
  }
  const project = await openForCode(db, services, principal, item.project_id, 'work');
  const omitted = new Set(request.omit ?? []);
  const edits = new Map((request.edits ?? []).map((edit) => [edit.id, edit.body]));
  const taken = section.entries
    .filter((entry) => !omitted.has(entry.id))
    .map((entry) => ({ ...entry, body: edits.get(entry.id) ?? entry.body }));
  const key: SectionKey = section.key;
  if (request.decision === 'accepted') {
    if (key === 'memories') {
      await saveMemories(
        db,
        services,
        principal,
        { orgId, projectId: project.id, importId: item.import_id, itemId: item.id },
        taken,
      );
    } else if (key !== 'secrets') {
      await writeFiles(project.dir, taken);
    }
  } else if (key === 'secrets') {
    const stored = new Set(
      (item.secrets === null ? [] : parsed(item.secrets)).filter((f) => f.status === 'stored').map((f) => f.name),
    );
    for (const entry of section.entries) {
      if (entry.target.kind !== 'secret' || !stored.has(entry.target.name)) continue;
      await deleteForProject({ db, services }, principal, project.id, entry.target.name).catch((error: unknown) => {
        if (!(error instanceof HttpError && error.code === 'not_found')) throw error;
      });
      stored.delete(entry.target.name);
    }
  }
  const next: StoredReport = {
    ...report,
    sections: report.sections.map((entry) =>
      entry.key === key
        ? {
            ...entry,
            decision: request.decision,
            accepted: request.decision === 'accepted' ? taken.map((one) => ({ id: one.id, body: one.body })) : [],
          }
        : entry,
    ),
  };
  await importsDb(db).updateTable('code_import_items').set({ report: next }).where('id', '=', item.id).execute();
  return viewOf(item, next);
}

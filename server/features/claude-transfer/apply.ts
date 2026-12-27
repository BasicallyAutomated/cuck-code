/**
 * Applying a checked bundle (./bundle.ts) to a project, part by part, with no AI (./mapping.ts says what each part
 * becomes). One transfer row per project and Claude Code folder: a second transfer of the same project updates it,
 * and every part is written so that applying the same bundle again creates nothing new (memory notes are claimed by
 * bundle path and content hash; files are rewritten whole; handoffs and transcripts are replaced by run and session;
 * the project documents write no version for an unchanged body; the knowledge index skips unchanged files).
 *
 * A part that fails is a warning and the transfer `partial`; the others still land. Each part's writes are one short
 * transaction (the app's SQLite has one connection); the knowledge index embeds outside of any (./knowledge.ts).
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import { createMemory, forgetMemory, MemoryRefusal, provenanceFor } from '@cuckcode/memory';
import {
  CLAUDE_TRANSFER_PARTS,
  CLAUDE_TRANSFER_PATHS,
  claudeLedgerCounts,
  type ClaudeTransfer,
  type ClaudeTransferApplied,
  type ClaudeTransferAreaView,
  type ClaudeTransferPart,
  type ClaudeTransferSourceRef,
  type ProjectDocumentKind,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { openForCode } from '../code/workspace.ts';
import {
  areaForText,
  areaHolding,
  projectTree,
  saveAreaSuggestions,
  suggestAreas,
  type ProjectTree,
} from '../imports/areas.ts';
import { writeInside } from '../imports/report/files.ts';
import { callerOf } from '../memory/engine.ts';
import { engineFor } from '../memory/engine-for.ts';
import { machinesReachedBy, type ReachedMachine } from '../memory/machine-reach.ts';
import { documentsDb } from '../memory/documents/repo.ts';
import { ProjectDocumentsService } from '../memory/documents/service.ts';
import type { CheckedBundle } from './bundle.ts';
import { indexProjectKnowledge } from './knowledge.ts';
import {
  handoffOf,
  handoffText,
  inheritedRule,
  sameHandoff,
  ledgerFileName,
  ledgerFileText,
  machineNamed,
  memoryDocumentPath,
  memoryNote,
  namesHost,
  placeInstruction,
  planDocumentPath,
  projectPlanText,
  userRule,
} from './mapping.ts';
import { appFolder, dataFolder, readIfFile, writeIfChanged, type Context, type Mutable } from './context.ts';
import { applyToolMemory, applyToolRules } from './tool-notes.ts';
import { claudeTransferDb, transferView, type TransferRow } from './repo.ts';

const P = CLAUDE_TRANSFER_PATHS;

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

export interface ApplyOptions {
  /** Default: every part the bundle holds except `userInstructions` (asked for by name only). */
  readonly parts?: readonly ClaudeTransferPart[];
  readonly indexKnowledge?: boolean;
  readonly analysis?: boolean;
}

/** The parts this apply writes: the asked ones (or the default), each only when the bundle holds it. */
export function chosenParts(
  inBundle: Readonly<Record<ClaudeTransferPart, boolean>>,
  asked: readonly ClaudeTransferPart[] | undefined,
): Readonly<Record<ClaudeTransferPart, boolean>> {
  const wanted = new Set(asked ?? CLAUDE_TRANSFER_PARTS.filter((part) => part !== 'userInstructions'));
  return Object.fromEntries(CLAUDE_TRANSFER_PARTS.map((part) => [part, wanted.has(part) && inBundle[part]])) as Record<
    ClaudeTransferPart,
    boolean
  >;
}

const EMPTY_APPLIED: ClaudeTransferApplied = {
  memoryNotes: { created: 0, unchanged: 0, review: 0, refused: 0 },
  memoryDocuments: 0,
  rules: { written: 0, alreadyRead: 0 },
  userRule: 'skipped',
  planDocuments: 0,
  projectPlan: false,
  ledgerFile: null,
  ledger: { done: 0, inProgress: 0, open: 0 },
  handoffs: 0,
  transcripts: { sessions: 0, turns: 0 },
  knowledge: null,
};

async function writeDocument(
  c: Context,
  db: Kysely<CoreTables>,
  kind: ProjectDocumentKind,
  body: string,
  /** Two bodies that say the same (default: equal); a body the same as the current one writes no version. */
  same: (current: string, next: string) => boolean = (current, next) => current === next,
): Promise<boolean> {
  const service = new ProjectDocumentsService(documentsDb(db), c.orgId, c.services.now);
  const caller = callerOf(c.principal, [c.project.id]);
  const current = (await service.versions(caller, c.project.id, kind)).current;
  if (current !== null && same(current.body, body)) return false;
  const before = current?.version ?? 0;
  const after = await service.write(caller, {
    projectId: c.project.id,
    kind,
    body,
    author: { kind: 'person', id: c.principal.userId, sessionId: null },
  });
  return after.version !== before;
}

/** A memory file of the bundle: the main folder's, or an included sibling folder's (`memory/sources/<slug>/…`). */
interface MemoryFile {
  readonly name: string;
  readonly fileName: string;
  readonly text: string;
  readonly source: ClaudeTransferSourceRef | null;
}

function memoryFiles(c: Context): MemoryFile[] {
  const sources = c.bundle.manifest.sources ?? [];
  const sourcesPrefix = `${P.memoryDir}/sources/`;
  const out: MemoryFile[] = [];
  for (const [name, text] of [...c.bundle.files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!name.startsWith(`${P.memoryDir}/`)) continue;
    if (name.startsWith(sourcesPrefix)) {
      const [slug = '', ...rest] = name.slice(sourcesPrefix.length).split('/');
      out.push({
        name,
        fileName: rest.join('/'),
        text,
        source: sources.find((source) => source.slug === slug) ?? null,
      });
    } else out.push({ name, fileName: name.slice(P.memoryDir.length + 1), text, source: null });
  }
  return out;
}

/** Where one note goes: its anchor, its area, and whether it waits in review (it names a host no machine is). */
interface Placement {
  readonly anchor: { readonly kind: 'person' | 'project' | 'machine'; readonly id: string };
  readonly area: string | null;
  readonly review: boolean;
}

export function placeNote(
  note: { readonly anchor: 'person' | 'project'; readonly text: string },
  source: ClaudeTransferSourceRef | null,
  context: {
    readonly personId: string;
    readonly projectId: string;
    readonly areas: readonly ClaudeTransferAreaView[];
    readonly machines: readonly ReachedMachine[];
  },
): Placement {
  if (note.anchor === 'person') return { anchor: { kind: 'person', id: context.personId }, area: null, review: false };
  const machine = machineNamed(note.text, context.machines);
  if (machine !== null) return { anchor: { kind: 'machine', id: machine.id }, area: null, review: false };
  const area =
    source?.kind === 'subfolder' && source.area !== null
      ? areaHolding(source.area, context.areas)
      : areaForText(note.text, context.areas);
  return { anchor: { kind: 'project', id: context.projectId }, area, review: namesHost(note.text) };
}

async function applyMemory(c: Context, applied: Mutable<ClaudeTransferApplied>): Promise<void> {
  const files = memoryFiles(c);
  for (const file of files) {
    await writeIfChanged(
      c.project.dir,
      memoryDocumentPath(dataFolder(c), file.name.slice(P.memoryDir.length + 1)),
      file.text,
    );
    applied.memoryDocuments += 1;
  }
  const notes = { created: 0, unchanged: 0, review: 0, refused: 0 };
  const placement = { scoped: 0, machine: 0, flagged: 0, duplicates: 0 };
  const machines = await transaction(c.services.db, (db) => machinesReachedBy(c.services, c.principal, db));
  await transaction(c.services.db, async (db) => {
    const tdb = claudeTransferDb(db);
    const caller = callerOf(c.principal, [c.project.id], { machineIds: machines.map((machine) => machine.id) });
    const deps = await engineFor(db, c.orgId, c.services, {});
    const actor = { kind: 'person' as const, personId: c.principal.userId };
    // The same note from two folders (the main key and a worktree's, say) is one note: the first in order wins.
    const seen = new Set<string>();
    for (const file of files) {
      if (file.fileName === 'MEMORY.md') continue;
      const note = memoryNote(file.fileName.split('/').pop() ?? file.fileName, file.text);
      const key = `${note.anchor}\u0000${note.text}`;
      if (seen.has(key)) {
        placement.duplicates += 1;
        continue;
      }
      seen.add(key);
      const place = placeNote(note, file.source, {
        personId: c.principal.userId,
        projectId: c.project.id,
        areas: c.areas,
        machines,
      });
      if (place.anchor.kind === 'machine') placement.machine += 1;
      else if (place.area !== null) placement.scoped += 1;
      if (place.review) placement.flagged += 1;
      const contentSha = sha(`${file.text}\u0000${JSON.stringify(place)}`);
      const claim = await tdb
        .selectFrom('claude_transfer_memories')
        .selectAll()
        .where('project_id', '=', c.project.id)
        .where('source_slug', '=', c.slug)
        .where('path', '=', file.name)
        .executeTakeFirst();
      if (claim?.content_sha === contentSha) {
        notes.unchanged += 1;
        continue;
      }
      try {
        if (claim !== undefined) {
          await forgetMemory(deps.host, caller, claim.memory_id, actor).catch((error: unknown) => {
            if (!(error instanceof MemoryRefusal && error.reason === 'not-found')) throw error;
          });
        }
        const memory = await createMemory(
          deps.host,
          caller,
          {
            anchor: place.anchor,
            kind: note.kind,
            categoryId: null,
            text: note.text,
            ...(place.area === null ? {} : { area: place.area }),
            ...(place.review ? { status: 'review' as const } : {}),
            provenance: provenanceFor(caller, `claude-transfer:${c.transferId}`, 'file', 0.9),
            toolName: null,
          },
          actor,
          { threshold: deps.reviewThreshold },
        );
        if (memory.status === 'review') notes.review += 1;
        else notes.created += 1;
        await tdb
          .deleteFrom('claude_transfer_memories')
          .where('project_id', '=', c.project.id)
          .where('source_slug', '=', c.slug)
          .where('path', '=', file.name)
          .execute();
        await tdb
          .insertInto('claude_transfer_memories')
          .values({
            project_id: c.project.id,
            source_slug: c.slug,
            path: file.name,
            content_sha: contentSha,
            memory_id: memory.id,
            created_at: c.services.now(),
          })
          .execute();
        await deps.host.jobs.enqueue({ kind: 'embed', memoryId: memory.id }, { dedupeKey: `embed:${memory.id}` });
      } catch (error) {
        if (!(error instanceof MemoryRefusal)) throw error;
        notes.refused += 1;
      }
    }
  });
  applied.memoryNotes = notes;
  applied.memoryPlacement = placement;
}

/** Suggests the project's areas from its tree and saves the new ones (a person confirms them). */
async function applyAreas(c: Context, applied: Mutable<ClaudeTransferApplied>): Promise<void> {
  const suggestions = await suggestAreas(c.project.dir, await c.tree());
  c.areas = await transaction(c.services.db, (db) => saveAreaSuggestions(db, c.project.id, suggestions));
  applied.areas = c.areas;
}

async function applyInstructions(c: Context, applied: Mutable<ClaudeTransferApplied>): Promise<void> {
  const rules = { written: 0, alreadyRead: 0 };
  const prefix = `${P.instructionsDir}/`;
  const held = new Set((await c.tree()).paths);
  for (const [name, text] of c.bundle.files) {
    if (!name.startsWith(prefix)) continue;
    const repoPath = name.slice(prefix.length);
    // The tree list is bounded: a file past it is still the project's when it is on disk.
    const inTree = held.has(repoPath) || (await readIfFile(c.project.dir, repoPath)) !== null;
    const placed = placeInstruction(appFolder(c), repoPath, text, inTree);
    if (placed === null || placed.kind === 'in-place') {
      rules.alreadyRead += 1;
      continue;
    }
    if (await writeIfChanged(c.project.dir, placed.path, placed.text)) rules.written += 1;
    else rules.alreadyRead += 1;
  }
  // The ancestors' instruction files Claude Code applied (D13): rules files marked with where they came from.
  for (const inherited of c.bundle.manifest.inheritedInstructions ?? []) {
    const text = c.bundle.files.get(inherited.path);
    if (text === undefined) continue;
    const placed = inheritedRule(appFolder(c), inherited, text);
    if (await writeIfChanged(c.project.dir, placed.path, placed.text)) rules.written += 1;
    else rules.alreadyRead += 1;
  }
  applied.rules = rules;
}

async function applyUserRule(c: Context, applied: Mutable<ClaudeTransferApplied>): Promise<void> {
  const text = c.bundle.files.get(P.userInstructions);
  if (text === undefined) return;
  const rule = userRule(appFolder(c), text);
  // Only when absent: a person's own file is never overwritten.
  if ((await readIfFile(c.project.dir, rule.path)) !== null) {
    applied.userRule = 'already_read';
    return;
  }
  await writeInside(c.project.dir, rule.path, rule.text);
  applied.userRule = 'written';
}

async function applyPlans(c: Context, applied: Mutable<ClaudeTransferApplied>): Promise<void> {
  const plans = [...c.bundle.files]
    .filter(([name]) => name.startsWith(`${P.plansDir}/`))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, text]) => ({ name: name.slice(P.plansDir.length + 1), text }));
  for (const plan of plans) {
    await writeIfChanged(c.project.dir, planDocumentPath(dataFolder(c), plan.name), plan.text);
    applied.planDocuments += 1;
  }
  const body = projectPlanText(plans);
  if (body !== null)
    applied.projectPlan = await transaction(c.services.db, (db) => writeDocument(c, db, 'plan', body.text));
}

async function applyLedger(c: Context, applied: Mutable<ClaudeTransferApplied>): Promise<void> {
  const ledger = c.bundle.ledger;
  if (ledger === null) return;
  applied.ledger = claudeLedgerCounts(ledger.lines);
  const text = ledgerFileText(ledger);
  if (text === null) return;
  const file = `${dataFolder(c)}/plans/${ledgerFileName(ledger)}`;
  await writeIfChanged(c.project.dir, file, text);
  applied.ledgerFile = file;
}

async function applyWorkflows(c: Context, applied: Mutable<ClaudeTransferApplied>): Promise<void> {
  const handoffs = c.bundle.runs.map(({ run }) => handoffOf(run));
  await transaction(c.services.db, async (db) => {
    const tdb = claudeTransferDb(db);
    for (const handoff of handoffs) {
      const existing = await tdb
        .selectFrom('claude_transfer_handoffs')
        .select('id')
        .where('transfer_id', '=', c.transferId)
        .where('run_id', '=', handoff.runId)
        .executeTakeFirst();
      const row = {
        transfer_id: c.transferId,
        run_id: handoff.runId,
        session_id: handoff.sessionId,
        name: handoff.name,
        state: handoff.state,
        body: JSON.stringify(handoff),
      };
      if (existing === undefined)
        await tdb
          .insertInto('claude_transfer_handoffs')
          .values({ id: randomUUID(), ...row })
          .execute();
      else await tdb.updateTable('claude_transfer_handoffs').set(row).where('id', '=', existing.id).execute();
    }
    await writeDocument(
      c,
      db,
      'handoff',
      handoffText(handoffs, {
        projectPath: c.bundle.manifest.source.projectPath,
        exportedAt: c.bundle.manifest.exportedAt,
      }),
      sameHandoff,
    );
  });
  applied.handoffs = handoffs.length;
}

async function applyTranscripts(c: Context, applied: Mutable<ClaudeTransferApplied>): Promise<void> {
  await transaction(c.services.db, async (db) => {
    const tdb = claudeTransferDb(db);
    for (const bundled of c.bundle.transcripts) {
      const item =
        bundled.source?.area == null
          ? bundled
          : { ...bundled, source: { ...bundled.source, area: areaHolding(bundled.source.area, c.areas) } };
      await tdb
        .deleteFrom('claude_transfer_transcripts')
        .where('transfer_id', '=', c.transferId)
        .where('session_id', '=', item.sessionId)
        .execute();
      await tdb
        .insertInto('claude_transfer_transcripts')
        .values({
          transfer_id: c.transferId,
          session_id: item.sessionId,
          last_at: item.lastAt === null ? null : new Date(item.lastAt),
          body: JSON.stringify(item),
        })
        .execute();
    }
  });
  applied.transcripts = {
    sessions: c.bundle.transcripts.length,
    turns: c.bundle.transcripts.reduce((sum, item) => sum + item.turns.length, 0),
  };
}

/** The transfer row for this project and Claude Code folder: updated when it exists (by source path), else made. */
async function claimRow(
  services: AppServices,
  principal: Principal,
  orgId: string,
  projectId: string,
  bundle: CheckedBundle,
  parts: Readonly<Record<ClaudeTransferPart, boolean>>,
): Promise<string> {
  const m = bundle.manifest;
  const now = services.now();
  const values = {
    status: 'applying' as const,
    source: JSON.stringify(m.source),
    exported_at: new Date(m.exportedAt),
    parts: JSON.stringify(parts),
    counts: JSON.stringify(m.counts),
    secret_scan: JSON.stringify(m.secretScan),
    truncated: JSON.stringify(m.truncated),
    warnings: '[]',
    error_code: null,
    error_message: null,
    bundle_sha: bundle.sha256,
    updated_at: now,
  };
  return transaction(services.db, async (db) => {
    const tdb = claudeTransferDb(db);
    const existing = await tdb
      .selectFrom('claude_transfers')
      .select('id')
      .where('project_id', '=', projectId)
      .where('source_slug', '=', m.source.slug)
      .executeTakeFirst();
    if (existing !== undefined) {
      await tdb.updateTable('claude_transfers').set(values).where('id', '=', existing.id).execute();
      return existing.id;
    }
    const id = randomUUID();
    await tdb
      .insertInto('claude_transfers')
      .values({
        ...values,
        id,
        org_id: orgId,
        project_id: projectId,
        created_by: principal.userId,
        source_slug: m.source.slug,
        applied: null,
        created_at: now,
      })
      .execute();
    return id;
  });
}

/** Applies `bundle` to the project; answers the transfer as it now stands. */
export async function applyClaudeTransfer(
  services: AppServices,
  principal: Principal,
  projectId: string,
  bundle: CheckedBundle,
  options: ApplyOptions = {},
): Promise<ClaudeTransfer> {
  const orgId = principal.org?.id;
  if (orgId === undefined) throw validation('Pick an organisation first.');
  const project = await openForCode(services.db, services, principal, projectId, 'work');
  const parts = chosenParts(bundle.manifest.parts, options.parts);
  const transferId = await claimRow(services, principal, orgId, project.id, bundle, parts);
  let tree: Promise<ProjectTree> | null = null;
  const c: Context = {
    services,
    principal,
    orgId,
    project,
    bundle,
    slug: bundle.manifest.source.slug,
    transferId,
    tree: () => (tree ??= projectTree(project.dir)),
    areas: [],
  };
  const applied: Mutable<ClaudeTransferApplied> = { ...EMPTY_APPLIED };
  const warnings: string[] = [];
  let failed = false;
  const step = async (label: string, work: () => Promise<void>): Promise<void> => {
    try {
      await work();
    } catch (error) {
      failed = true;
      services.log.warn({ err: error, transferId, part: label }, 'claude-transfer: a part could not be applied');
      warnings.push(`The ${label} could not be applied: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  await step('areas', () => applyAreas(c, applied));
  if (parts.memory) await step('memory', () => applyMemory(c, applied));
  if (parts.memory) await step('other tools’ notes', () => applyToolMemory(c, applied));
  if (parts.instructions) await step('instructions', () => applyInstructions(c, applied));
  if (parts.instructions) await step('other tools’ rules', () => applyToolRules(c, applied));
  if (parts.userInstructions) await step('user instructions', () => applyUserRule(c, applied));
  if (parts.plans) await step('plans', () => applyPlans(c, applied));
  if (parts.ledger) await step('ledger', () => applyLedger(c, applied));
  if (parts.workflows) await step('workflows', () => applyWorkflows(c, applied));
  if (parts.transcripts) await step('transcripts', () => applyTranscripts(c, applied));
  if (options.indexKnowledge !== false) {
    if (moduleRuns(services, 'knowledge-bases')) {
      await step('knowledge index', async () => {
        // The project index runs in the background (every tracked file, docs first): queued here, never walked inline.
        const indexed = await indexProjectKnowledge(services, {
          orgId,
          userId: principal.userId,
          projectId: project.id,
          projectName: project.name,
        });
        applied.knowledge = {
          documents: indexed.documents,
          passages: indexed.passages,
          embedded: indexed.embedded,
          indexing: indexed.queued,
        };
        if (!indexed.queued)
          warnings.push('The knowledge index was skipped: the project index is switched off in this build.');
      });
    } else warnings.push('The knowledge index was skipped: knowledge bases are not in this build.');
  }
  if (options.analysis === true) {
    warnings.push('The AI analysis is not run by a transfer: start it from the project’s import (Import again).');
  }
  const row = await transaction(services.db, async (db) => {
    const tdb = claudeTransferDb(db);
    await tdb
      .updateTable('claude_transfers')
      .set({
        status: failed ? 'partial' : 'done',
        applied: JSON.stringify(applied),
        warnings: JSON.stringify(warnings),
        updated_at: services.now(),
      })
      .where('id', '=', transferId)
      .execute();
    return tdb.selectFrom('claude_transfers').selectAll().where('id', '=', transferId).executeTakeFirstOrThrow();
  });
  return transferView(row);
}

/** One of the project's transfers, or `not_found`. */
export async function transferOf(db: Kysely<CoreTables>, projectId: string, transferId: string): Promise<TransferRow> {
  const row = await claudeTransferDb(db)
    .selectFrom('claude_transfers')
    .selectAll()
    .where('id', '=', transferId)
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The transfer');
  return row;
}

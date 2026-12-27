/**
 * The import's steps after the copy (A2d.2, A2d.4, A2d.5, A2d.6, A2d.7), in the order the design needs:
 *
 *   secrets    ./secrets.ts: found secrets moved into the store (`importFound`), then redacted or removed from the
 *              files. FIRST, so nothing later (the commit, the inventory, any AI) ever holds a value. A file HEAD
 *              already commits as it is stays as it is (a history that came with the project holds the value anyway)
 *   history    ./history.ts: a project with no `.git` gets its one "Imported" commit through the git service
 *   inventory  ./inventory.ts, no AI; then the project's areas suggested (./areas.ts) for the report
 *   analysis   ./analysis/gate.ts (may any AI read it, given its blocks?), ./analysis/run.ts (`/init`'s plan, then
 *              the subagents over the billed port), then the report (./report/build.ts)
 *
 * Each step records its phase before it starts and is safe to run again, so a resumed import picks up at the step it
 * was in. The job runs in system scope; the secret store is reached with rights narrowed to exactly the project this
 * import created (it was created and checked in the request).
 */
import { sql, type Kysely, type RawBuilder } from 'kysely';
import type { CodeImportPhase, CodeImportSecretFinding } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { Secret } from '../../core/secrets/index.ts';
import { importFound } from '../project-secrets/service.ts';
import type { SecretRights } from '../project-secrets/rights.ts';
import type { ProjectPlace } from '../storage/root.ts';
import { analysisOff, notAsked } from './analysis/gate.ts';
import { projectTree, saveAreaSuggestions, suggestAreas } from './areas.ts';
import { runAnalysis, type AnalysisDeps } from './analysis/run.ts';
import { blocksPending } from './blocks.ts';
import { committedUnchanged, currentBranch, importedCommit } from './history.ts';
import { buildInventory } from './inventory.ts';
import { parsed, type ImportsDb, type ItemRow, type ItemUpdate } from './repo.ts';
import { buildReport } from './report/build.ts';
import type { StoredReport } from './report/types.ts';
import { applyEdits, findingsOf, keepCommitted, scanProject } from './secrets.ts';

export const AFTER_COPY: readonly CodeImportPhase[] = ['secrets', 'history', 'inventory', 'analysis'];

/** A JSON value for a jsonb column: the JSON text as it is (the column's declared type reads it back parsed). */
export const jsonb = <T>(value: T, _db: Kysely<CoreTables>): RawBuilder<T> => sql<T>`${JSON.stringify(value)}`;

/**
 * The importer as a person (the `users` columns both identities have: the auth module's table in the old hosted build, the
 * local identity's in local mode), so the job imports neither.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type PeopleTables = {
  users: { id: string; email: string; display_name: string; email_verified_at: Date | null };
};

const findPerson = (db: Kysely<CoreTables>, userId: string) =>
  db
    .$extendTables<PeopleTables>()
    .selectFrom('users')
    .select(['email', 'display_name', 'email_verified_at'])
    .where('id', '=', userId)
    .executeTakeFirst();

export interface StepContext {
  readonly db: ImportsDb;
  readonly services: AppServices;
  readonly analysis: AnalysisDeps;
  readonly item: ItemRow;
  readonly orgId: string | null;
  readonly createdBy: string;
  readonly project: { readonly id: string; readonly dir: string; readonly place: ProjectPlace };
  readonly signal: AbortSignal;
  readonly patch: (values: ItemUpdate) => Promise<void>;
}

/** The importer as the secret store's sink names its writer (only `userId` is read there). */
async function importer(services: AppServices, userId: string): Promise<Principal> {
  const user = await findPerson(services.db, userId);
  return {
    userId,
    sessionId: 'code-import',
    email: user?.email ?? '',
    displayName: user?.display_name ?? '',
    emailVerified: user?.email_verified_at !== null && user?.email_verified_at !== undefined,
    reauthAt: services.now(),
    org: null,
  };
}

/** The store's rights for the job: manage exactly this project, nothing else. */
const onlyThisProject = (projectId: string, place: ProjectPlace): SecretRights => ({
  project: (_db, _services, _principal, asked) =>
    Promise.resolve(asked === projectId ? { place, manage: true } : { place, manage: false }),
  org: () => ({ orgId: '', list: false, manage: false }),
});

async function secretsStep(context: StepContext): Promise<void> {
  const { project, services } = context;
  const scanned = await scanProject(project.dir, services.config.PROJECT_FOLDER, context.signal);
  // A history that came with the project already commits these values: their files stay exactly as committed.
  const scan = keepCommitted(scanned, await committedUnchanged(project.dir, [...scanned.edits.keys()]));
  const byName = new Map(scan.secrets.map((secret) => [secret.name, secret]));
  const outcome =
    byName.size === 0
      ? { imported: [], skipped: [] }
      : await importFound(
          { db: services.db, services, rights: onlyThisProject(project.id, project.place) },
          await importer(services, context.createdBy),
          project.id,
          [...byName.values()].map((secret) => ({
            name: secret.name,
            value: new Secret(secret.value),
            foundAt: secret.foundAt,
          })),
        );
  await applyEdits(project.dir, scan.edits);
  // A resumed scan finds nothing in files it already redacted: what it found before stays on the item.
  const before = context.item.secrets === null ? [] : parsed(context.item.secrets);
  const found = findingsOf(scan.secrets, outcome);
  const key = (entry: CodeImportSecretFinding) => `${entry.name}\u0000${entry.foundAt}`;
  const earlier = new Map(before.map((entry) => [key(entry), entry]));
  const seen = new Set(found.map(key));
  // A kept file holds its value again on a resumed scan, so the store answers `exists` for what this import stored.
  const merged: CodeImportSecretFinding[] = [
    ...before.filter((entry) => !seen.has(key(entry))),
    ...found.map((entry) => {
      const previous = earlier.get(key(entry));
      return entry.status === 'exists' && previous?.status === 'stored' ? { ...entry, status: previous.status } : entry;
    }),
  ];
  await context.patch({ secrets: jsonb(merged, context.db) });
}

async function historyStep(context: StepContext, history: ItemRow['history']): Promise<void> {
  if (history === 'pending') await importedCommitStep(context);
  // The project row names the branch its folder has (a clone's own, or the one the "Imported" commit made): the
  // import created it as an empty folder with no branch, so the project list read "No branch" (overnight 2026-11-19).
  const branch = await currentBranch(context.project.dir);
  if (branch !== null)
    await context.db.updateTable('code_projects').set({ branch }).where('id', '=', context.project.id).execute();
}

async function importedCommitStep(context: StepContext): Promise<void> {
  const user = await findPerson(context.services.db, context.createdBy);
  const person = user === undefined ? null : { name: user.display_name, email: user.email };
  const outcome = await importedCommit(
    context.project.dir,
    context.item.id,
    person,
    context.services.config.PROJECT_FOLDER,
  );
  await context.patch({ history: outcome.history, history_note: outcome.note });
}

async function analysisStep(context: StepContext): Promise<void> {
  const { db, item, project } = context;
  const fresh = await db
    .selectFrom('code_import_items')
    .selectAll()
    .where('id', '=', item.id)
    .executeTakeFirstOrThrow();
  const current = fresh as ItemRow;
  // Blocks first (A2d.3): whether any AI may read it, from the blocks the project has now and the AI policy.
  // Not asked (the request said `analysis: false`) wins before anything is asked of a model or a policy.
  const off =
    notAsked(current.analysis === null ? null : parsed(current.analysis)) ??
    (await analysisOff(context.analysis, {
      services: context.services,
      userId: context.createdBy,
      orgId: context.orgId,
      projectId: project.id,
      blocksPending: blocksPending(current),
    }));
  const result = await runAnalysis(
    context.analysis,
    {
      services: context.services,
      off,
      name: item.name,
      dataFolder: context.services.config.PROJECT_FOLDER,
      dir: project.dir,
      projectId: project.id,
      who: { userId: context.createdBy, orgId: context.orgId },
      inventory: current.inventory === null ? null : parsed(current.inventory),
      previous: current.analysis_outputs === null ? null : parsed(current.analysis_outputs),
      previousRuns: current.analysis === null ? null : parsed(current.analysis).runs,
      progress: (analysis, outputs) =>
        context.patch({ analysis: jsonb(analysis, context.db), analysis_outputs: jsonb(outputs, context.db) }),
    },
    context.signal,
  );
  let previous: StoredReport | null = null;
  if (current.reimport_of !== null) {
    const before = await db
      .selectFrom('code_import_items')
      .select('report')
      .where('id', '=', current.reimport_of)
      .executeTakeFirst();
    previous = before?.report === null || before?.report === undefined ? null : parsed(before.report);
  }
  const known = await db
    .selectFrom('code_import_memories')
    .select('proposal_id')
    .where('project_id', '=', project.id)
    .execute();
  const staged = current.report === null ? null : parsed(current.report);
  const report = buildReport({
    dataFolder: context.services.config.PROJECT_FOLDER,
    init: result.init,
    outputs: result.outputs,
    secrets: current.secrets === null ? [] : parsed(current.secrets),
    previous,
    knownMemories: new Set(known.map((row) => row.proposal_id)),
    files: staged?.files ?? null,
  });
  await context.patch({
    analysis: jsonb(result.analysis, context.db),
    analysis_outputs: jsonb(result.outputs, context.db),
    report: jsonb(report, context.db),
  });
}

/**
 * The project's areas (./areas.ts): `detectAreas` over the copied tree, the new suggestions saved for the person to
 * confirm in the report. Never fails the import: a tree it cannot read gives no suggestions.
 */
async function areasStep(context: StepContext): Promise<void> {
  try {
    const dir = context.project.dir;
    const suggestions = await suggestAreas(dir, await projectTree(dir));
    await saveAreaSuggestions(context.db, context.project.id, suggestions);
  } catch (error) {
    context.services.log.warn({ err: error, itemId: context.item.id }, 'import: areas could not be suggested');
  }
}

/** Runs the steps after the copy, from the one `phase` names (a fresh import: from the first). */
export async function afterCopy(
  context: StepContext,
  phase: CodeImportPhase,
  history: ItemRow['history'],
): Promise<void> {
  const start = Math.max(0, AFTER_COPY.indexOf(phase));
  for (const step of AFTER_COPY.slice(start)) {
    context.signal.throwIfAborted();
    await context.patch({ phase: step, heartbeat_at: context.services.now() });
    if (step === 'secrets') await secretsStep(context);
    else if (step === 'history') await historyStep(context, history);
    else if (step === 'inventory') {
      await context.patch({ inventory: jsonb(await buildInventory(context.project.dir), context.db) });
      await areasStep(context);
    } else await analysisStep(context);
  }
}

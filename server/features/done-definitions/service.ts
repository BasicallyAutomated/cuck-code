/**
 * A project's definition of done (A2b.3): stored as versions, edited by whoever may work in the project, drafted by
 * `/init` from the commands it proved (./proposal.ts), and read by the verifier at every check (`definitionReader`),
 * so a change made while a task runs is applied at its next check. The verifier's verdicts are kept per task.
 *
 * Reads go through the request's handle (row-level security: the project's visibility); writes go through the
 * system handle after `openForCode(..., 'work')`, the Code tab's own "may change this project".
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import * as z from 'zod';
import type {
  DoneCheck,
  DoneDefinition as RuntimeDoneDefinition,
  VerifierReportWithDone,
} from '../../../packages/agent-runtime/src/contract/done.ts';
import type {
  CodeDoneView,
  CodeInitCommand,
  DoneDefinition,
  UpdateCodeDoneRequest,
  VerifierVerdict,
} from '../../../src/api/contract/index.ts';
import { doneCheckResultSchema, doneCheckSchema, mutationReportSchema } from '../../../src/api/worker/http/done.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { isUniqueViolation } from '../../core/db/errors.ts';
import { systemFor } from '../../core/db/portable.ts';
import { conflict, HttpError, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { draftFromCommands, type DoneDraft } from './proposal.ts';
import { doneDb, type DoneDb } from './repo.ts';

const checksSchema = z.array(doneCheckSchema);
const idsSchema = z.array(z.string());
const mutationSchema = z.object({ enabled: z.boolean(), maxMutants: z.number(), timeoutMs: z.number() });
const unprovenSchema = z.array(z.object({ command: z.string(), note: z.string() }));
const MAX_VERDICTS = 10;

interface DefinitionRow {
  version: number;
  checks: unknown;
  required: unknown;
  mutation: unknown;
  source: 'person' | 'prover';
  updated_at: Date;
}

function definitionOf(projectId: string, row: DefinitionRow): DoneDefinition {
  return {
    projectId,
    version: row.version,
    checks: checksSchema.parse(row.checks),
    required: idsSchema.parse(row.required),
    mutation: mutationSchema.parse(row.mutation),
    source: row.source,
    updatedAt: row.updated_at.toISOString(),
  };
}

async function latest(db: DoneDb, projectId: string): Promise<DefinitionRow | undefined> {
  return db
    .selectFrom('code_done_definitions')
    .select(['version', 'checks', 'required', 'mutation', 'source', 'updated_at'])
    .where('project_id', '=', projectId)
    .orderBy('version', 'desc')
    .executeTakeFirst();
}

/** What the verifier reads: the project's current definition, in the runtime's shape (system handle). */
export function definitionReader(
  services: Pick<AppServices, 'db'>,
): (projectId: string) => Promise<RuntimeDoneDefinition | null> {
  return async (projectId) => {
    const row = await latest(doneDb(services.db), projectId);
    if (row === undefined) return null;
    const definition = definitionOf(projectId, row);
    return { ...definition, updatedAt: row.updated_at.getTime() };
  };
}

async function mayWork(db: Kysely<CoreTables>, services: AppServices, principal: Principal, projectId: string) {
  try {
    await openForCode(db, services, principal, projectId, 'work');
    return true;
  } catch (error) {
    if (error instanceof HttpError && error.code === 'forbidden') return false;
    throw error;
  }
}

export async function doneView(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<CodeDoneView> {
  await openForCode(db, services, principal, projectId, 'read');
  const ddb = doneDb(db);
  const versions = await ddb
    .selectFrom('code_done_definitions')
    .select(['version', 'source', 'updated_at', 'updated_by'])
    .where('project_id', '=', projectId)
    .orderBy('version', 'desc')
    .execute();
  const current = await latest(ddb, projectId);
  const proposal = await ddb
    .selectFrom('code_done_proposals')
    .selectAll()
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  const verdicts = await ddb
    .selectFrom('code_done_verdicts')
    .selectAll()
    .where('project_id', '=', projectId)
    .orderBy('at', 'desc')
    .limit(MAX_VERDICTS)
    .execute();
  return {
    projectId,
    definition: current === undefined ? null : definitionOf(projectId, current),
    versions: versions.map((row) => ({
      version: row.version,
      source: row.source,
      updatedAt: row.updated_at.toISOString(),
      updatedBy: row.updated_by,
    })),
    proposal:
      proposal === undefined
        ? null
        : {
            definition: definitionOf(projectId, {
              version: 0,
              checks: proposal.checks,
              required: proposal.required,
              mutation: proposal.mutation,
              source: 'prover',
              updated_at: proposal.proposed_at,
            }),
            unproven: unprovenSchema.parse(proposal.unproven),
            proposedAt: proposal.proposed_at.toISOString(),
          },
    verdicts: verdicts.map((row): VerifierVerdict => ({
      taskId: row.task_id,
      definitionVersion: row.definition_version,
      results: z.array(doneCheckResultSchema).parse(row.results),
      mutation: row.mutation === null ? null : mutationReportSchema.parse(row.mutation),
      agrees: row.agrees,
      at: row.at.toISOString(),
    })),
    canEdit: await mayWork(db, services, principal, projectId),
  };
}

/** The writes past row-level security a request makes: the system handle, or the request's own on SQLite (L.6). */
const systemOf = (db: Kysely<CoreTables>, services: AppServices): Kysely<CoreTables> => systemFor(services.db, db);

/** Writes the next version; refused with `conflict` when the current one is not `baseVersion`. */
async function writeVersion(
  db: Kysely<CoreTables>,
  services: AppServices,
  projectId: string,
  body: Omit<UpdateCodeDoneRequest, 'checks'> & { readonly checks: readonly DoneCheck[] },
  source: 'person' | 'prover',
  by: string,
): Promise<void> {
  const system = doneDb(systemOf(db, services));
  const current = (await latest(system, projectId))?.version ?? null;
  if (current !== body.baseVersion) {
    throw conflict(`The definition of done is at version ${String(current ?? 0)} now: reload it and edit that.`);
  }
  try {
    await system
      .insertInto('code_done_definitions')
      .values({
        project_id: projectId,
        version: (current ?? 0) + 1,
        checks: JSON.stringify(body.checks),
        required: JSON.stringify(body.required),
        mutation: JSON.stringify(body.mutation),
        source,
        updated_by: by,
        updated_at: services.now(),
      })
      .execute();
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('Someone saved the definition of done at the same moment: reload it.');
    throw error;
  }
}

export async function saveDone(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  body: UpdateCodeDoneRequest,
): Promise<CodeDoneView> {
  await openForCode(db, services, principal, projectId, 'work');
  await writeVersion(db, services, projectId, body, 'person', principal.userId);
  return doneView(db, services, principal, projectId);
}

export async function proposeDone(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  commands: readonly CodeInitCommand[],
): Promise<CodeDoneView> {
  await openForCode(db, services, principal, projectId, 'work');
  const draft: DoneDraft = draftFromCommands(commands);
  if (draft.checks.length === 0) throw validation('/init proved no command to draw a definition of done from.');
  const row = {
    checks: JSON.stringify(draft.checks),
    required: JSON.stringify(draft.required),
    mutation: JSON.stringify(draft.mutation),
    unproven: JSON.stringify(draft.unproven),
    proposed_by: principal.userId,
    proposed_at: services.now(),
  };
  await doneDb(systemOf(db, services))
    .insertInto('code_done_proposals')
    .values({ project_id: projectId, ...row })
    .onConflict((oc) => oc.column('project_id').doUpdateSet(row))
    .execute();
  return doneView(db, services, principal, projectId);
}

export async function decideProposal(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  decision: 'accept' | 'drop',
): Promise<CodeDoneView> {
  await openForCode(db, services, principal, projectId, 'work');
  const system = doneDb(systemOf(db, services));
  const proposal = await system
    .selectFrom('code_done_proposals')
    .selectAll()
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  if (proposal === undefined) throw notFound('The /init draft of the definition of done');
  if (decision === 'accept') {
    await writeVersion(
      db,
      services,
      projectId,
      {
        checks: checksSchema.parse(proposal.checks),
        required: idsSchema.parse(proposal.required),
        mutation: mutationSchema.parse(proposal.mutation),
        baseVersion: (await latest(system, projectId))?.version ?? null,
      },
      'prover',
      principal.userId,
    );
  }
  await system.deleteFrom('code_done_proposals').where('project_id', '=', projectId).execute();
  return doneView(db, services, principal, projectId);
}

/** Keeps the verifier's verdict on a task (system handle: the session's host records it). */
export async function recordVerdict(
  services: Pick<AppServices, 'db' | 'now'>,
  input: {
    readonly projectId: string;
    readonly taskId: string;
    readonly sessionId: string | null;
    readonly report: VerifierReportWithDone;
  },
): Promise<void> {
  await doneDb(services.db)
    .insertInto('code_done_verdicts')
    .values({
      id: randomUUID(),
      project_id: input.projectId,
      task_id: input.taskId,
      session_id: input.sessionId,
      definition_version: input.report.definitionVersion,
      results: JSON.stringify(input.report.results),
      mutation: input.report.mutation === null ? null : JSON.stringify(input.report.mutation),
      agrees: input.report.agrees,
      at: services.now(),
    })
    .execute();
}

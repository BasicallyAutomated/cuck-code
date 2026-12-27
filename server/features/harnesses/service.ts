/**
 * Per-project harnesses (A4g.4; the contract is packages/agent-runtime/src/harnesses): the agent's operating setup
 * for one kind of work, kept per project by name and versioned. Rules:
 *
 *  - A person who may work in the project SAVES a harness: it is active at once (the newest active version of a
 *    name is the one tasks get; the one before it is superseded). A save that changes nothing adds no version.
 *  - An agent PROPOSES one (a new harness or a change to one): it is `proposed`, and no task and no run may pick it
 *    until a person accepts it. Rejecting keeps it, with why. A proposal names the agent session it came from,
 *    which must be a session of the same project.
 *  - A TASK picks a harness by name and gets its setup (`taskSetup`): its tools, mode, tier and budget limited by the
 *    harness, whatever the task asked for. A workflow run picks one the same way (../workflows/run.ts): its tiers,
 *    loop policy and budget then limit the run.
 *  - Every version carries a note (what changed and why).
 */
import { harnessProblem, taskSetup, type HarnessSpec } from '@cuckcode/agent-runtime/harnesses';
import { stableJson } from '@cuckcode/agent-runtime/workflows';
import type { Kysely } from 'kysely';
import type {
  CodeHarness,
  CodeHarnessList,
  CodeHarnessTaskRequest,
  CodeHarnessTaskSetup,
  DecideCodeHarnessRequest,
  ProposeCodeHarnessRequest,
  SaveCodeHarnessRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, HttpError, notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import type { SessionTables } from '../sessions/store.ts';
import { noteProblem } from '../workflows/notes.ts';
import { workflowsDb, type WorkflowDb, type WorkflowTables } from '../workflows/repo.ts';
import { jsonOf, projectFor } from '../workflows/service.ts';

type HarnessRow = Omit<WorkflowTables['code_harnesses'], 'id' | 'created_at' | 'proposed_by_agent'> & {
  readonly id: string;
  readonly created_at: Date;
  readonly proposed_by_agent: boolean;
};

/** The rules proposals follow (the verifier's mutant lets a proposal be active at once). */
export interface HarnessRules {
  readonly proposalsWait: boolean;
}
export const HARNESS_RULES: HarnessRules = { proposalsWait: true };

/** A stored spec (written only by this module, after harnessProblem passed). */
function specOf(value: unknown): HarnessSpec {
  const spec = jsonOf<HarnessSpec | null>(value, null);
  if (spec === null) throw new HttpError('server', 'A harness is missing its spec.');
  return spec;
}

function view(row: HarnessRow, names: ReadonlyMap<string, string>): CodeHarness {
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    status: row.status,
    spec: specOf(row.spec),
    note: row.note,
    proposedByAgent: row.proposed_by_agent,
    proposedSessionId: row.proposed_session_id,
    createdBy: row.created_by === null ? null : (names.get(row.created_by) ?? null),
    createdAt: row.created_at.toISOString(),
    decidedBy: row.decided_by === null ? null : (names.get(row.decided_by) ?? null),
    decidedAt: row.decided_at?.toISOString() ?? null,
    decisionNote: row.decision_note,
  };
}

async function namesOf(wdb: WorkflowDb, rows: readonly HarnessRow[]): Promise<ReadonlyMap<string, string>> {
  const ids = [
    ...new Set(rows.flatMap((row) => [row.created_by, row.decided_by]).filter((id): id is string => id !== null)),
  ];
  if (ids.length === 0) return new Map();
  const users = await wdb.selectFrom('users').select(['id', 'display_name']).where('id', 'in', ids).execute();
  return new Map(users.map((user) => [user.id, user.display_name]));
}

async function rowsOf(wdb: WorkflowDb, projectId: string, name?: string): Promise<HarnessRow[]> {
  let query = wdb.selectFrom('code_harnesses').selectAll().where('project_id', '=', projectId);
  if (name !== undefined) query = query.where('name', '=', name);
  return query.orderBy('name').orderBy('version', 'desc').limit(2000).execute();
}

/** The newest ACTIVE version of the project's harness `name` (what a task or a run gets), or why there is none. */
export async function activeHarness(
  wdb: WorkflowDb,
  projectId: string,
  name: string,
): Promise<{ readonly name: string; readonly version: number; readonly spec: HarnessSpec }> {
  const rows = await rowsOf(wdb, projectId, name);
  const active = rows.find((row) => row.status === 'active');
  if (active === undefined) {
    if (rows.some((row) => row.status === 'proposed'))
      throw new HttpError('validation', `The harness ${name} is proposed and waits for a person to accept it.`);
    throw notFound(`A harness called ${name}`);
  }
  return { name: active.name, version: active.version, spec: specOf(active.spec) };
}

export async function listHarnesses(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<CodeHarnessList> {
  const project = await projectFor(db, services, principal, projectId, 'read');
  const wdb = workflowsDb(db);
  const rows = await rowsOf(wdb, project.id);
  const names = await namesOf(wdb, rows);
  let canWork = true;
  try {
    await projectFor(db, services, principal, project.id, 'work');
  } catch (error) {
    if (!(error instanceof HttpError) || error.code !== 'forbidden') throw error;
    canWork = false;
  }
  return { harnesses: rows.map((row) => view(row, names)), canWork };
}

async function insertVersion(
  wdb: WorkflowDb,
  services: AppServices,
  principal: Principal,
  projectId: string,
  body: SaveCodeHarnessRequest,
  status: 'active' | 'proposed',
  sessionId: string | null,
): Promise<string> {
  const latest = (await rowsOf(wdb, projectId, body.name))[0];
  const inserted = await wdb
    .insertInto('code_harnesses')
    .values({
      project_id: projectId,
      name: body.name,
      version: (latest?.version ?? 0) + 1,
      spec: JSON.stringify(body.spec),
      status,
      note: body.note.trim(),
      proposed_by_agent: sessionId !== null || status === 'proposed',
      proposed_session_id: sessionId,
      created_by: principal.userId,
      created_at: services.now(),
      decided_by: status === 'active' ? principal.userId : null,
      decided_at: status === 'active' ? services.now() : null,
      decision_note: null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  if (status === 'active') await supersede(wdb, projectId, body.name, inserted.id);
  return inserted.id;
}

/** Every other active version of the name is superseded by `keep`. */
async function supersede(wdb: WorkflowDb, projectId: string, name: string, keep: string): Promise<void> {
  await wdb
    .updateTable('code_harnesses')
    .set({ status: 'superseded' })
    .where('project_id', '=', projectId)
    .where('name', '=', name)
    .where('status', '=', 'active')
    .where('id', '!=', keep)
    .execute();
}

function checked(body: SaveCodeHarnessRequest): void {
  const problem = harnessProblem(body.spec) ?? noteProblem(body.note);
  if (problem !== null) throw new HttpError('validation', problem);
}

async function readBack(wdb: WorkflowDb, id: string): Promise<CodeHarness> {
  const row = (await wdb
    .selectFrom('code_harnesses')
    .selectAll()
    .where('id', '=', id)
    .executeTakeFirstOrThrow()) as HarnessRow;
  return view(row, await namesOf(wdb, [row]));
}

export async function saveHarness(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  body: SaveCodeHarnessRequest,
): Promise<CodeHarness> {
  const project = await projectFor(db, services, principal, projectId, 'work');
  checked(body);
  const wdb = workflowsDb(db);
  const current = (await rowsOf(wdb, project.id, body.name)).find((row) => row.status === 'active');
  if (current !== undefined && stableJson(jsonOf(current.spec, {})) === stableJson(body.spec))
    return readBack(wdb, current.id);
  return readBack(wdb, await insertVersion(wdb, services, principal, project.id, body, 'active', null));
}

export async function proposeHarness(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  body: ProposeCodeHarnessRequest,
  rules: HarnessRules = HARNESS_RULES,
): Promise<CodeHarness> {
  const project = await projectFor(db, services, principal, projectId, 'work');
  checked(body);
  const wdb = workflowsDb(db);
  if (body.sessionId !== null) {
    const session = await db
      .$extendTables<SessionTables>()
      .selectFrom('agent_sessions')
      .select('project_id')
      .where('id', '=', body.sessionId)
      .executeTakeFirst();
    if (session?.project_id !== project.id) throw notFound('That agent session in this project');
  }
  const id = await insertVersion(
    wdb,
    services,
    principal,
    project.id,
    body,
    rules.proposalsWait ? 'proposed' : 'active',
    body.sessionId,
  );
  return readBack(wdb, id);
}

export async function decideHarness(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  harnessId: string,
  body: DecideCodeHarnessRequest,
): Promise<CodeHarness> {
  const project = await projectFor(db, services, principal, projectId, 'work');
  if (!isUuid(harnessId)) throw notFound('That harness');
  const wdb = workflowsDb(db);
  const row = await wdb
    .selectFrom('code_harnesses')
    .selectAll()
    .where('id', '=', harnessId)
    .where('project_id', '=', project.id)
    .executeTakeFirst();
  if (row === undefined) throw notFound('That harness');
  if (row.status !== 'proposed') throw conflict('Only a proposed harness can be accepted or rejected.');
  if (!body.accept && body.note.trim() === '') throw new HttpError('validation', 'Say why it is rejected.');
  await wdb
    .updateTable('code_harnesses')
    .set({
      status: body.accept ? 'active' : 'rejected',
      decided_by: principal.userId,
      decided_at: services.now(),
      decision_note: body.note.trim() === '' ? null : body.note.trim(),
    })
    .where('id', '=', row.id)
    .execute();
  if (body.accept) await supersede(wdb, project.id, row.name, row.id);
  return readBack(wdb, row.id);
}

export async function harnessTaskSetup(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  name: string,
  body: CodeHarnessTaskRequest,
): Promise<CodeHarnessTaskSetup> {
  const project = await projectFor(db, services, principal, projectId, 'read');
  const harness = await activeHarness(workflowsDb(db), project.id, name);
  const setup = taskSetup(harness.spec, body);
  return { harness: { name: harness.name, version: harness.version }, ...setup };
}

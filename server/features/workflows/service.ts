/**
 * Saving, versioning and promoting workflows (A4g.3). Rules:
 *
 *  - A workflow is saved per project BY NAME. A save whose script differs from the latest version's (by SHA-256) is
 *    the next version; an identical one changes nothing (no empty versions). Versions are never edited or deleted.
 *  - Reading needs the project (its visibility); saving and running need the right to work in it.
 *  - PROMOTING copies one version (its script, frozen) into a library: the organisation's (`org`, its managers:
 *    `projects.manage`, and only from a project the organisation can see) or the server's (`hub`, server admins:
 *    `server.manage`). A later promotion of the same name replaces that library's entry.
 *  - A4g.11: a version is the script AND how it works (`how`), the chain it declares and the placement policy it
 *    names; a change to any of them is the next version, and a new version must say what changed and why (a save
 *    without a note is refused). The description is checked against the script at save (`flags`, kept with the
 *    version and shown beside it). Forks, diffs and the library search are ./library.ts.
 */
import { createHash } from 'node:crypto';
import {
  checkDescription,
  EMPTY_HOW,
  OUTPUT_NAME,
  scriptOutline,
  stableJson,
  WORKFLOW_NAME,
  type DescriptionFlag,
  type HowItWorks,
} from '@cuckcode/agent-runtime/workflows';
import type { Kysely } from 'kysely';
import type {
  CodeWorkflow,
  CodeWorkflowChain,
  CodeWorkflowKitView,
  CodeWorkflowParent,
  CodeWorkflowLibrary,
  CodeWorkflowLibraryEntry,
  CodeWorkflowList,
  CodeWorkflowRun,
  CodeWorkflowSource,
  PromoteCodeWorkflowRequest,
  SaveCodeWorkflowRequest,
} from '../../../src/api/contract/index.ts';
import { can, isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, HttpError, notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode, type OpenProject } from '../code/workspace.ts';
import { noteProblem } from './notes.ts';
import { latestPolicy } from './placement.ts';
import { workflowsDb, type WorkflowDb } from './repo.ts';
import { shippedLibraryEntries } from './templates/build-program/index.ts';
import { runView } from './views.ts';

export const EMPTY_CHAIN: CodeWorkflowChain = { calls: [], outputs: [], waitsOn: [] };

/** A JSON column as written (a string on SQLite, a value on the old hosted database). */
export const jsonOf = <T>(value: unknown, fallback: T): T => {
  if (value === null || value === undefined) return fallback;
  return (typeof value === 'string' ? (JSON.parse(value) as T) : (value as T)) ?? fallback;
};
export const howOf = (value: unknown): HowItWorks => ({ ...EMPTY_HOW, ...jsonOf<Partial<HowItWorks>>(value, {}) });
export const chainOf = (value: unknown): CodeWorkflowChain => ({
  ...EMPTY_CHAIN,
  ...jsonOf<Partial<CodeWorkflowChain>>(value, {}),
});

/** The rules a save follows, in one object so the verifier can break one (a mutant). */
export interface SaveRules {
  /** A new version must carry a change note (a mutant takes a version without one). */
  readonly requireNote: boolean;
  /** The description is checked against the script (a mutant flags nothing). */
  readonly checkDescription: boolean;
}
export const SAVE_RULES: SaveRules = { requireNote: true, checkDescription: true };

/** The description checked against the script (the version's `flags`). */
export function descriptionFlags(
  source: string,
  how: HowItWorks,
  chain: CodeWorkflowChain,
): readonly DescriptionFlag[] {
  return checkDescription(
    how,
    scriptOutline(source),
    chain.waitsOn.map((wait) => `${wait.workflow}:${wait.output}`),
  );
}

/** Why a declared chain is not one, or null. */
function chainProblem(name: string, chain: CodeWorkflowChain): string | null {
  for (const call of chain.calls)
    if (!WORKFLOW_NAME.test(call) || call === name) return `A workflow calls other workflows by name (${call}).`;
  for (const output of chain.outputs) if (!OUTPUT_NAME.test(output)) return `${output} is not an output name.`;
  for (const wait of chain.waitsOn) {
    if (!WORKFLOW_NAME.test(wait.workflow) || wait.workflow === name)
      return `A workflow waits on another workflow’s output (${wait.workflow}).`;
    if (!OUTPUT_NAME.test(wait.output)) return `${wait.output} is not an output name.`;
  }
  return null;
}

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The project for `need`, or the HTTP error a person sees. */
export const projectFor = (
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  need: 'read' | 'work',
): Promise<OpenProject> => openForCode(db, services, principal, projectId, need);

async function mayWork(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<boolean> {
  try {
    await projectFor(db, services, principal, projectId, 'work');
    return true;
  } catch (error) {
    if (error instanceof HttpError && error.code === 'forbidden') return false;
    throw error;
  }
}

/** One workflow of the project, or not_found. */
export async function workflowRow(wdb: WorkflowDb, projectId: string, workflowId: string) {
  if (!isUuid(workflowId)) throw notFound('The workflow');
  const row = await wdb
    .selectFrom('code_workflows')
    .selectAll()
    .where('id', '=', workflowId)
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The workflow');
  return row;
}

async function workflowView(wdb: WorkflowDb, workflowId: string): Promise<CodeWorkflow> {
  const row = await wdb.selectFrom('code_workflows').selectAll().where('id', '=', workflowId).executeTakeFirstOrThrow();
  const versions = await wdb
    .selectFrom('code_workflow_versions as v')
    .leftJoin('users as u', 'u.id', 'v.created_by')
    .select([
      'v.version',
      'v.sha',
      'v.source',
      'v.note',
      'v.created_at',
      'v.how',
      'v.flags',
      'v.chain',
      'v.placement',
      'u.display_name',
    ])
    .where('v.workflow_id', '=', workflowId)
    .orderBy('v.version', 'desc')
    .execute();
  const promotions = await wdb
    .selectFrom('code_workflow_library')
    .select(['scope', 'version'])
    .where('from_workflow_id', '=', workflowId)
    .execute();
  const last = await wdb
    .selectFrom('code_workflow_runs')
    .selectAll()
    .where('workflow_id', '=', workflowId)
    .orderBy('started_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  const lastRun: CodeWorkflowRun | null = last === undefined ? null : runView(last);
  const kit = await latestKit(wdb, workflowId);
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    description: row.description,
    latestVersion: row.latest_version,
    versions: versions.map((version) => ({
      version: version.version,
      sha: version.sha,
      bytes: Buffer.byteLength(version.source),
      note: version.note,
      createdBy: version.display_name ?? null,
      createdAt: version.created_at.toISOString(),
      how: howOf(version.how),
      flags: jsonOf<DescriptionFlag[]>(version.flags, []),
      chain: chainOf(version.chain),
      placement: version.placement,
    })),
    promotions: promotions.map((promotion) => ({ scope: promotion.scope, version: promotion.version })),
    lastRun,
    updatedAt: row.updated_at.toISOString(),
    forkedFrom: jsonOf<CodeWorkflowParent | null>(row.forked_from, null),
    kit,
  };
}

/** The workflow's newest kit (A4g.5), as the contract shows it. */
export async function latestKit(wdb: WorkflowDb, workflowId: string): Promise<CodeWorkflowKitView | null> {
  const row = await wdb
    .selectFrom('code_workflow_kits')
    .selectAll()
    .where('workflow_id', '=', workflowId)
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (row === undefined) return null;
  const kit = jsonOf<{ files: { path: string }[]; subject: string; check: string }>(row.kit, {
    files: [],
    subject: '',
    check: '',
  });
  const proof = jsonOf<{ reason: string | null; planted: number; caught: number; surviving: string[] }>(row.proof, {
    reason: null,
    planted: 0,
    caught: 0,
    surviving: [],
  });
  return {
    version: row.version,
    sha: row.sha,
    status: row.status,
    reason: proof.reason,
    files: kit.files.map((file) => file.path),
    subject: kit.subject,
    check: kit.check,
    planted: proof.planted,
    caught: proof.caught,
    surviving: proof.surviving,
    note: row.note,
    createdAt: row.created_at.toISOString(),
  };
}

export async function listWorkflows(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<CodeWorkflowList> {
  const project = await projectFor(db, services, principal, projectId, 'read');
  const wdb = workflowsDb(db);
  const rows = await wdb
    .selectFrom('code_workflows')
    .select('id')
    .where('project_id', '=', project.id)
    .orderBy('updated_at', 'desc')
    .limit(500)
    .execute();
  const workflows = [];
  for (const row of rows) workflows.push(await workflowView(wdb, row.id));
  return { workflows, canWork: await mayWork(db, services, principal, project.id) };
}

export async function saveWorkflow(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  body: SaveCodeWorkflowRequest,
  rules: SaveRules = SAVE_RULES,
): Promise<CodeWorkflow> {
  const project = await projectFor(db, services, principal, projectId, 'work');
  if (!/\bexport\s+default\b/.test(body.source)) {
    throw new HttpError('validation', 'A workflow exports a default async function (wf, args).');
  }
  const how = { ...EMPTY_HOW, ...body.how };
  const chain = { ...EMPTY_CHAIN, ...body.chain };
  const placement = body.placement ?? null;
  const problem = chainProblem(body.name, chain);
  if (problem !== null) throw new HttpError('validation', problem);
  const wdb = workflowsDb(db);
  if (placement !== null && (await latestPolicy(wdb, project.id, placement)) === null)
    throw new HttpError('validation', `This project has no placement policy called ${placement}.`);
  const sha = sha256(body.source);
  const now = services.now();
  const version = (number: number) => ({
    version: number,
    source: body.source,
    sha,
    note: body.note.trim(),
    created_by: principal.userId,
    created_at: now,
    how: JSON.stringify(how),
    flags: JSON.stringify(rules.checkDescription ? descriptionFlags(body.source, how, chain) : []),
    chain: JSON.stringify(chain),
    placement,
  });
  const requireNote = () => {
    const missing = rules.requireNote ? noteProblem(body.note) : null;
    if (missing !== null) throw new HttpError('validation', missing);
  };
  const existing = await wdb
    .selectFrom('code_workflows')
    .selectAll()
    .where('project_id', '=', project.id)
    .where('name', '=', body.name)
    .executeTakeFirst();
  if (existing === undefined) {
    requireNote();
    const created = await wdb
      .insertInto('code_workflows')
      .values({
        project_id: project.id,
        name: body.name,
        description: body.description,
        latest_version: 1,
        created_at: now,
        updated_at: now,
        forked_from: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await wdb
      .insertInto('code_workflow_versions')
      .values({ workflow_id: created.id, ...version(1) })
      .execute();
    return workflowView(wdb, created.id);
  }
  const latest = await wdb
    .selectFrom('code_workflow_versions')
    .select(['sha', 'how', 'chain', 'placement'])
    .where('workflow_id', '=', existing.id)
    .where('version', '=', existing.latest_version)
    .executeTakeFirst();
  const unchanged =
    latest?.sha === sha &&
    stableJson(howOf(latest.how)) === stableJson(how) &&
    stableJson(chainOf(latest.chain)) === stableJson(chain) &&
    latest.placement === placement;
  if (unchanged && existing.description === body.description) return workflowView(wdb, existing.id);
  if (!unchanged) {
    requireNote();
    const next = existing.latest_version + 1;
    await wdb
      .insertInto('code_workflow_versions')
      .values({ workflow_id: existing.id, ...version(next) })
      .execute();
    await wdb.updateTable('code_workflows').set({ latest_version: next }).where('id', '=', existing.id).execute();
  }
  await wdb
    .updateTable('code_workflows')
    .set({ description: body.description, updated_at: now })
    .where('id', '=', existing.id)
    .execute();
  return workflowView(wdb, existing.id);
}

export async function versionSource(wdb: WorkflowDb, workflowId: string, version: number) {
  const row = await wdb
    .selectFrom('code_workflow_versions')
    .select(['source', 'sha', 'version'])
    .where('workflow_id', '=', workflowId)
    .where('version', '=', version)
    .executeTakeFirst();
  if (row === undefined) throw notFound('That version');
  return row;
}

export async function workflowSource(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  workflowId: string,
  version: string,
): Promise<CodeWorkflowSource> {
  const project = await projectFor(db, services, principal, projectId, 'read');
  const wdb = workflowsDb(db);
  const row = await workflowRow(wdb, project.id, workflowId);
  const number = Number(version);
  if (!Number.isInteger(number) || number < 1) throw notFound('That version');
  const source = await versionSource(wdb, row.id, number);
  return { workflowId: row.id, version: source.version, source: source.source };
}

export async function promoteWorkflow(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  workflowId: string,
  body: PromoteCodeWorkflowRequest,
  /** The version's script (the verifier's mutant reads another). */
  sourceOf: typeof versionSource = versionSource,
): Promise<CodeWorkflowLibraryEntry> {
  const project = await projectFor(db, services, principal, projectId, 'read');
  const orgId = principal.org?.id ?? null;
  if (body.scope === 'org') {
    if (orgId === null || !can(principal, 'projects.manage'))
      throw forbidden('Only the organisation’s managers can promote to its library.');
  } else if (!isServerAdmin(principal)) {
    throw forbidden('Only a server admin can promote to the server’s library.');
  }
  const wdb = workflowsDb(db);
  const row = await workflowRow(wdb, project.id, workflowId);
  const version = await sourceOf(wdb, row.id, body.version);
  const extras = await wdb
    .selectFrom('code_workflow_versions')
    .select(['how', 'chain', 'placement'])
    .where('workflow_id', '=', row.id)
    .where('version', '=', version.version)
    .executeTakeFirst();
  const scopeOrg = body.scope === 'org' ? orgId : null;
  const values = {
    scope: body.scope,
    org_id: scopeOrg,
    name: row.name,
    description: row.description,
    version: version.version,
    source: version.source,
    sha: version.sha,
    from_project_id: project.id,
    from_workflow_id: row.id,
    promoted_by: principal.userId,
    promoted_at: services.now(),
    how: JSON.stringify(howOf(extras?.how)),
    chain: JSON.stringify(chainOf(extras?.chain)),
    placement: extras?.placement ?? null,
  };
  const same = wdb
    .selectFrom('code_workflow_library')
    .select('id')
    .where('scope', '=', body.scope)
    .where('name', '=', row.name);
  const existing = await (
    scopeOrg === null ? same.where('org_id', 'is', null) : same.where('org_id', '=', scopeOrg)
  ).executeTakeFirst();
  const id =
    existing === undefined
      ? (await wdb.insertInto('code_workflow_library').values(values).returning('id').executeTakeFirstOrThrow()).id
      : (
          await wdb
            .updateTable('code_workflow_library')
            .set(values)
            .where('id', '=', existing.id)
            .returning('id')
            .executeTakeFirstOrThrow()
        ).id;
  const entries = await libraryEntries(wdb, orgId);
  const entry = entries.find((item) => item.id === id);
  if (entry === undefined) throw new HttpError('server', 'The promoted entry could not be read back.');
  return entry;
}

/** The organisation's entries and the server's (row-level security says the same; this also holds on SQLite). */
export async function libraryEntries(wdb: WorkflowDb, orgId: string | null): Promise<CodeWorkflowLibraryEntry[]> {
  const rows = await wdb
    .selectFrom('code_workflow_library as l')
    .leftJoin('users as u', 'u.id', 'l.promoted_by')
    .select([
      'l.id',
      'l.scope',
      'l.name',
      'l.description',
      'l.version',
      'l.sha',
      'l.from_project_id',
      'l.promoted_at',
      'l.how',
      'u.display_name',
    ])
    .where((eb) =>
      orgId === null
        ? eb('l.scope', '=', 'hub')
        : eb.or([eb('l.scope', '=', 'hub'), eb.and([eb('l.scope', '=', 'org'), eb('l.org_id', '=', orgId)])]),
    )
    .orderBy('l.scope')
    .orderBy('l.name')
    .limit(1000)
    .execute();
  const saved: CodeWorkflowLibraryEntry[] = rows.map((row) => ({
    id: row.id,
    scope: row.scope,
    name: row.name,
    description: row.description,
    version: row.version,
    sha: row.sha,
    fromProjectId: row.from_project_id,
    promotedBy: row.display_name ?? null,
    promotedAt: row.promoted_at.toISOString(),
    how: howOf(row.how),
  }));
  // The workflows the product ships (A4g.13): server-wide, in every library, promoted by nobody.
  return [...saved, ...shippedLibraryEntries()];
}

/** The library the person may read: their current organisation's, and the server's. */
export async function workflowLibrary(db: Kysely<CoreTables>, principal: Principal): Promise<CodeWorkflowLibrary> {
  return { entries: await libraryEntries(workflowsDb(db), principal.org?.id ?? null) };
}

export { workflowView };

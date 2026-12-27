/**
 * Placement policies (A4g.12): a project's named, versioned rules for which machine runs which of a workflow's jobs
 * (../../../packages/agent-runtime/src/workflows/placement.ts decides; this keeps them). A workflow version REFERS to
 * a policy by name and never repeats its rules, so an edited policy (its next version) moves every flow that uses it
 * to other machines without an edit to any flow. A machine is a sandbox runner (its id); the runner must be one this
 * server knows (RUNNER_SECRETS), or the save is refused.
 *
 * Reading needs the project; saving needs the right to work in it, and a note saying what changed and why.
 */
import type { PlacementPolicy, PlacementRule } from '@cuckcode/agent-runtime/workflows';
import type { Kysely } from 'kysely';
import type {
  CodePlacementPolicy,
  CodePlacementPolicyList,
  SaveCodePlacementPolicyRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { noteProblem } from './notes.ts';
import { workflowsDb, type WorkflowDb } from './repo.ts';
import { projectFor } from './service.ts';

/** The machines this server can place a job on: its sandbox runners. */
export const knownMachines = (services: AppServices): readonly string[] => Object.keys(services.config.RUNNER_SECRETS);

const rulesOf = (value: unknown): readonly PlacementRule[] =>
  (typeof value === 'string' ? (JSON.parse(value) as PlacementRule[]) : (value as PlacementRule[] | null)) ?? [];

/** The newest version of the project's policy `name`, or null. */
export async function latestPolicy(wdb: WorkflowDb, projectId: string, name: string): Promise<PlacementPolicy | null> {
  const row = await wdb
    .selectFrom('code_placement_policies')
    .selectAll()
    .where('project_id', '=', projectId)
    .where('name', '=', name)
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row === undefined
    ? null
    : { name: row.name, version: row.version, rules: rulesOf(row.rules), fallback: row.fallback };
}

async function usedBy(wdb: WorkflowDb, projectId: string): Promise<ReadonlyMap<string, string[]>> {
  const rows = await wdb
    .selectFrom('code_workflows as w')
    .innerJoin('code_workflow_versions as v', (join) =>
      join.onRef('v.workflow_id', '=', 'w.id').onRef('v.version', '=', 'w.latest_version'),
    )
    .select(['w.name', 'v.placement'])
    .where('w.project_id', '=', projectId)
    .execute();
  const map = new Map<string, string[]>();
  for (const row of rows) {
    if (row.placement === null) continue;
    map.set(row.placement, [...(map.get(row.placement) ?? []), row.name]);
  }
  return map;
}

export async function listPolicies(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<CodePlacementPolicyList> {
  const project = await projectFor(db, services, principal, projectId, 'read');
  const wdb = workflowsDb(db);
  const rows = await wdb
    .selectFrom('code_placement_policies as p')
    .leftJoin('users as u', 'u.id', 'p.created_by')
    .select(['p.name', 'p.version', 'p.rules', 'p.fallback', 'p.note', 'p.created_at', 'u.display_name'])
    .where('p.project_id', '=', project.id)
    .orderBy('p.name')
    .orderBy('p.version', 'desc')
    .execute();
  const users = await usedBy(wdb, project.id);
  const seen = new Set<string>();
  const policies: CodePlacementPolicy[] = [];
  for (const row of rows) {
    if (seen.has(row.name)) continue;
    seen.add(row.name);
    policies.push({
      name: row.name,
      version: row.version,
      rules: rulesOf(row.rules).map((rule) => ({ kind: rule.kind, steps: rule.steps, machine: rule.machine })),
      fallback: row.fallback,
      note: row.note,
      createdBy: row.display_name ?? null,
      createdAt: row.created_at.toISOString(),
      usedBy: users.get(row.name) ?? [],
    });
  }
  return { policies };
}

export async function savePolicy(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  body: SaveCodePlacementPolicyRequest,
): Promise<CodePlacementPolicy> {
  const project = await projectFor(db, services, principal, projectId, 'work');
  const machines = knownMachines(services);
  for (const machine of [...body.rules.map((rule) => rule.machine), ...(body.fallback === null ? [] : [body.fallback])])
    if (!machines.includes(machine))
      throw new HttpError('validation', `No machine called ${machine} runs sandboxes here.`);
  const wdb = workflowsDb(db);
  const latest = await latestPolicy(wdb, project.id, body.name);
  const same =
    latest !== null && JSON.stringify(latest.rules) === JSON.stringify(body.rules) && latest.fallback === body.fallback;
  if (!same) {
    const problem = noteProblem(body.note);
    if (problem !== null) throw new HttpError('validation', problem);
    await wdb
      .insertInto('code_placement_policies')
      .values({
        project_id: project.id,
        name: body.name,
        version: (latest?.version ?? 0) + 1,
        rules: JSON.stringify(
          body.rules.map((rule) => ({ kind: rule.kind, steps: rule.steps, machine: rule.machine })),
        ),
        fallback: body.fallback,
        note: body.note.trim(),
        created_by: principal.userId,
        created_at: services.now(),
      })
      .execute();
  }
  const list = await listPolicies(db, services, principal, project.id);
  const saved = list.policies.find((policy) => policy.name === body.name);
  if (saved === undefined) throw new HttpError('server', 'The policy could not be read back.');
  return saved;
}

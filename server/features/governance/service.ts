/**
 * The governance endpoints' work (A4b.1, A4b.4, A4b.5): read and set the organisation's AI policy and blocks, a
 * project's blocks, and "where this project's information went".
 *
 * Who: the AI policy and the organisation's blocks are read by every member (every model call asks them) and set by
 * `org.manage`; a project's blocks and trail are read by whoever can see the project and set by its managers (the
 * same right as its network settings). Writes go through the system handle after these checks.
 */
import type { Kysely } from 'kysely';
import { catalogueOf } from '@cuckcode/model-routing';
import type {
  AiPolicy,
  AiPolicyView,
  CodeProjectDataTrail,
  DataTrailEntry,
  GovernanceBlockList,
  UpdateGovernanceBlocksRequest,
} from '../../../src/api/contract/index.ts';
import { can, requirePermission, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { MANAGE_PERMISSION } from '../accounts/context.ts';
import { mayManage } from '../code/projects-service.ts';
import { openForCode, workspacesOf } from '../code/workspace.ts';
import { governanceDb } from './repo.ts';
import { listBlocks, loadPolicy, monthSpend, savePolicy, saveBlocks } from './store.ts';
import { systemFor } from '../../core/db/portable.ts';

export const TRAIL_PAGE = 200;

function orgOf(principal: Principal): string {
  const org = principal.org;
  if (org === null) throw validation('Pick an organisation first.');
  return org.id;
}

export async function aiPolicyView(db: Kysely<CoreTables>, principal: Principal, now: Date): Promise<AiPolicyView> {
  const orgId = orgOf(principal);
  const stored = await loadPolicy(db, orgId);
  return {
    policy: stored.policy,
    stored: stored.stored,
    updatedAt: stored.updatedAt?.toISOString() ?? null,
    monthSpendUsd: Math.round((await monthSpend(db, orgId, now)) * 100) / 100,
    canChange: can(principal, MANAGE_PERMISSION),
  };
}

export async function setAiPolicy(
  system: Kysely<CoreTables>,
  principal: Principal,
  policy: AiPolicy,
  now: Date,
): Promise<AiPolicyView> {
  requirePermission(principal, MANAGE_PERMISSION);
  const orgId = orgOf(principal);
  const catalogue = catalogueOf();
  const unknown = (policy.allowedModels ?? []).filter((id) => !catalogue.has(id));
  if (unknown.length > 0) throw validation(`Not in the model catalogue: ${unknown.join(', ')}.`);
  await savePolicy(system, orgId, policy, principal.userId, now);
  return aiPolicyView(system, principal, now);
}

export async function orgBlocks(db: Kysely<CoreTables>, principal: Principal): Promise<GovernanceBlockList> {
  const orgId = orgOf(principal);
  return { blocks: await listBlocks(db, 'org', orgId), canChange: can(principal, MANAGE_PERMISSION) };
}

export async function setOrgBlocks(
  system: Kysely<CoreTables>,
  principal: Principal,
  body: UpdateGovernanceBlocksRequest,
  now: Date,
): Promise<GovernanceBlockList> {
  requirePermission(principal, MANAGE_PERMISSION);
  const orgId = orgOf(principal);
  await saveBlocks(system, 'org', orgId, body.blocks, principal.userId, now);
  return { blocks: await listBlocks(system, 'org', orgId), canChange: true };
}

/** "Where this project's information went": its newest trail rows beside its blocks and its organisation's. */
export async function projectDataTrail(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<CodeProjectDataTrail> {
  const project = await openForCode(db, services, principal, projectId, 'read');
  const gdb = governanceDb(db);
  const rows = await gdb
    .selectFrom('data_trail as t')
    .leftJoin('users as u', 'u.id', 't.user_id')
    .select([
      't.id',
      't.at',
      't.surface',
      't.session_id',
      't.destination_kind',
      't.destination',
      't.outcome',
      't.detail',
      't.bytes',
      'u.display_name',
    ])
    .where('t.project_id', '=', project.id)
    .orderBy('t.at', 'desc')
    .orderBy('t.id', 'desc')
    .limit(TRAIL_PAGE)
    .execute();
  // A session is its person's: its title shows only to whoever can see it (row-level security on this handle).
  const sessionIds = [
    ...new Set(rows.map((row) => row.session_id).filter((id): id is string => id !== null && isUuid(id))),
  ];
  const titles = new Map<string, string>();
  if (sessionIds.length > 0) {
    const sessions = await db
      .$extendTables<{ agent_sessions: { id: string; title: string } }>()
      .selectFrom('agent_sessions')
      .select(['id', 'title'])
      .where('id', 'in', sessionIds)
      .execute();
    for (const session of sessions) titles.set(session.id, session.title);
  }
  const orgId = project.place.scope === 'org' ? project.place.orgId : null;
  return {
    projectBlocks: await listBlocks(db, 'project', project.id),
    // The organisation's blocks apply here whichever organisation the reader is in now (system scope, read only).
    orgBlocks: orgId === null ? [] : await listBlocks(systemFor(services.db, db), 'org', orgId),
    canChange: mayManage(principal, project.place),
    enforcement: 'local',
    items: rows.map((row): DataTrailEntry => ({
      id: row.id,
      at: row.at.toISOString(),
      surface: row.surface,
      sessionId: row.session_id,
      sessionTitle: row.session_id === null ? null : (titles.get(row.session_id) ?? null),
      person: row.display_name ?? null,
      destinationKind: row.destination_kind,
      destination: row.destination,
      outcome: row.outcome,
      detail: row.detail,
      bytes: row.bytes === null ? null : Number(row.bytes),
    })),
  };
}

export async function setProjectBlocks(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  body: UpdateGovernanceBlocksRequest,
): Promise<CodeProjectDataTrail> {
  const project = await openForCode(db, services, principal, projectId, 'read');
  if (!mayManage(principal, project.place)) throw forbidden("Only the project's managers can change its blocks.");
  await saveBlocks(systemFor(services.db, db), 'project', project.id, body.blocks, principal.userId, services.now());
  // A running sandbox gets the new blocks at once (its proxy's block list), as a network change would.
  await workspacesOf(services)
    .networkChanged(project)
    .catch((error: unknown) => {
      services.log.warn({ err: error, projectId: project.id }, 'governance: a sandbox did not take the new blocks yet');
    });
  return projectDataTrail(db, services, principal, project.id);
}

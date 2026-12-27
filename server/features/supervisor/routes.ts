/**
 * The supervisor's endpoints (src/api/contract/supervisor-status.ts): a project's watched agents, its latest steps
 * and its thresholds, through the person's row-level-security transaction (their own sessions' targets and events);
 * the thresholds and the protections (./protections.ts) of the project (`projects.manage`) or of the organisation
 * (`org.manage`).
 */
import type { SupervisorSignal } from '@cuckcode/agent-runtime';
import type { CodeSupervisorStatus, SupervisorEvent } from '../../../src/api/contract/index.ts';
import {
  codeSupervisorStatusSchema,
  updateSupervisorProtectionsRequestSchema,
  updateSupervisorThresholdsRequestSchema,
} from '../../../src/api/worker/http/supervisor-status.ts';
import { can, requirePermission, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { validation } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import type { Kysely } from 'kysely';
import { protectionsFor, saveProtections } from './protections.ts';
import { json, supervisorDb, type EventRow } from './repo.ts';
import { saveThresholds, thresholdsFor } from './thresholds.ts';

const RANK = { green: 0, amber: 1, red: 2 } as const;

export function eventView(row: EventRow): SupervisorEvent {
  const signal = json<SupervisorSignal>(row.signal);
  return {
    id: row.id,
    finding: {
      kind: signal.kind,
      target: signal.target,
      evidence: signal.evidence,
      source: signal.source,
      at: new Date(signal.at).toISOString(),
    },
    action: json(row.action),
    health: row.health,
    at: row.at.toISOString(),
  };
}

async function statusOf(
  db: Kysely<CoreTables>,
  principal: Principal,
  projectId: string,
): Promise<CodeSupervisorStatus> {
  const handle = supervisorDb(db);
  const targets = await handle
    .selectFrom('supervisor_targets')
    .selectAll()
    .where('project_id', '=', projectId)
    .orderBy('updated_at', 'desc')
    .limit(50)
    .execute();
  const events = await handle
    .selectFrom('supervisor_events')
    .selectAll()
    .where('project_id', '=', projectId)
    .orderBy('at', 'desc')
    .orderBy('id', 'desc')
    .limit(20)
    .execute();
  const layers = await thresholdsFor(db, principal.org?.id ?? null, projectId);
  const protections = await protectionsFor(db, principal.org?.id ?? null, projectId);
  const health = targets.reduce<CodeSupervisorStatus['health']>(
    (worst, target) => (RANK[target.health] > RANK[worst] ? target.health : worst),
    'green',
  );
  return {
    projectId,
    health,
    targets: targets.map((target) => ({
      key: target.target_key,
      sessionId: target.session_id,
      health: target.health,
      signal: target.signal,
      lastAction: target.last_action,
      updatedAt: target.updated_at.toISOString(),
    })),
    events: events.map(eventView),
    thresholds: { organization: layers.organisation, project: layers.project, effective: layers.effective },
    protections: {
      organization: protections.organisation,
      project: protections.project,
      effective: protections.effective,
    },
    canEditProject: can(principal, 'projects.manage'),
    canEditOrganization: can(principal, 'org.manage'),
  };
}

export function supervisorRoutes(routes: Routes, services: AppServices): void {
  routes.add('getCodeSupervisor', { response: codeSupervisorStatusSchema }, async ({ path, ctx }) => {
    const principal = signedIn(ctx);
    await openForCode(ctx.db, services, principal, path.projectId, 'read');
    return statusOf(ctx.db, principal, path.projectId);
  });
  routes.add(
    'updateCodeSupervisorThresholds',
    { body: updateSupervisorThresholdsRequestSchema, response: codeSupervisorStatusSchema },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      await openForCode(ctx.db, services, principal, path.projectId, 'read');
      if (principal.org === null) throw validation('Pick an organisation first.');
      requirePermission(principal, body.scope === 'project' ? 'projects.manage' : 'org.manage');
      await saveThresholds(
        ctx.db,
        {
          orgId: principal.org.id,
          projectId: body.scope === 'project' ? path.projectId : '',
          userId: principal.userId,
          at: services.now(),
        },
        body.thresholds,
      );
      return statusOf(ctx.db, principal, path.projectId);
    },
  );
  routes.add(
    'updateCodeSupervisorProtections',
    { body: updateSupervisorProtectionsRequestSchema, response: codeSupervisorStatusSchema },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      await openForCode(ctx.db, services, principal, path.projectId, 'read');
      if (principal.org === null) throw validation('Pick an organisation first.');
      requirePermission(principal, body.scope === 'project' ? 'projects.manage' : 'org.manage');
      await saveProtections(
        ctx.db,
        {
          orgId: principal.org.id,
          projectId: body.scope === 'project' ? path.projectId : '',
          userId: principal.userId,
          at: services.now(),
        },
        body.protections,
      );
      return statusOf(ctx.db, principal, path.projectId);
    },
  );
}

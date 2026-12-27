/**
 * The working trees' routes (src/api/contract/worktrees.ts, `machinesApi`): a project's trees and a device's, and
 * create, sync, push and wipe. Reading needs the project's `read`; changing needs its `work` (A1.13); a device's
 * wipe-all is its owner's and touches only trees of projects the caller may change. Every route runs in the system
 * scope (`db: 'system'`): the tree service writes the registry on the app's handle while it waits for git and the
 * device, which a request transaction would hold SQLite's one writer against.
 */
import type { Kysely } from 'kysely';
import {
  createWorkingTreeRequestSchema,
  deviceWorktreesSchema,
  projectWorktreesSchema,
  pushWorkingTreeRequestSchema,
  pushWorkingTreeResultSchema,
  syncWorkingTreeRequestSchema,
  syncWorkingTreeResultSchema,
  wipeWorkingTreesAnswerSchema,
  wipeWorkingTreesRequestSchema,
  workingTreeSchema,
} from '../../../../src/api/worker/http/worktrees.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import type { CoreTables } from '../../../core/db/database.ts';
import { HttpError } from '../../../core/errors.ts';
import { signedIn, type Routes } from '../../../core/http/routes.ts';
import type { AppServices } from '../../../core/module.ts';
import { openForCode } from '../../code/workspace.ts';
import type { ProjectAccess, TreeService } from './service.ts';

/** The project for `principal`, with whether they may change its trees; null when they cannot read it. */
export async function projectAccess(
  db: Kysely<CoreTables>,
  app: AppServices,
  principal: Principal,
  projectId: string,
): Promise<ProjectAccess | null> {
  let project;
  try {
    project = await openForCode(db, app, principal, projectId, 'read');
  } catch (error) {
    if (error instanceof HttpError && error.code === 'not_found') return null;
    throw error;
  }
  const canChange = await openForCode(db, app, principal, projectId, 'work').then(
    () => true,
    () => false,
  );
  return { project, canChange };
}

async function mustRead(db: Kysely<CoreTables>, app: AppServices, principal: Principal, projectId: string) {
  const access = await projectAccess(db, app, principal, projectId);
  if (access === null) throw new HttpError('not_found', 'The project does not exist.');
  return access;
}

export function treeRoutes(routes: Routes, app: AppServices, trees: () => TreeService): void {
  routes.add('listProjectWorktrees', { db: 'system', response: projectWorktreesSchema }, async ({ path, ctx }) =>
    trees().listProject(await mustRead(ctx.db, app, signedIn(ctx), path.projectId)),
  );
  routes.add('getWorktree', { db: 'system', response: workingTreeSchema }, async ({ path, ctx }) =>
    trees().get(await mustRead(ctx.db, app, signedIn(ctx), path.projectId), path.treeId),
  );
  routes.add(
    'createWorktree',
    { db: 'system', body: createWorkingTreeRequestSchema, response: workingTreeSchema, idempotent: false },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      return trees().create(await mustRead(ctx.db, app, principal, path.projectId), principal.userId, body);
    },
  );
  routes.add(
    'syncWorktree',
    { db: 'system', body: syncWorkingTreeRequestSchema, response: syncWorkingTreeResultSchema, idempotent: false },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      const access = await mustRead(ctx.db, app, principal, path.projectId);
      return trees().sync(access, principal.userId, path.treeId, body.fastForward ?? true);
    },
  );
  routes.add(
    'pushWorktree',
    { db: 'system', body: pushWorkingTreeRequestSchema, response: pushWorkingTreeResultSchema, idempotent: false },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      const access = await mustRead(ctx.db, app, principal, path.projectId);
      return trees().push(access, principal.userId, path.treeId, body.wip ?? false);
    },
  );
  routes.add(
    'wipeWorktree',
    { db: 'system', body: wipeWorkingTreesRequestSchema, response: wipeWorkingTreesAnswerSchema, idempotent: false },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      const access = await mustRead(ctx.db, app, principal, path.projectId);
      return trees().wipeOne(access, principal.userId, path.treeId, body.mode ?? null);
    },
  );
  routes.add(
    'wipeProjectWorktrees',
    { db: 'system', body: wipeWorkingTreesRequestSchema, response: wipeWorkingTreesAnswerSchema, idempotent: false },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      const access = await mustRead(ctx.db, app, principal, path.projectId);
      return trees().wipeProject(access, principal.userId, body.mode ?? null);
    },
  );
  routes.add('listDeviceWorktrees', { db: 'system', response: deviceWorktreesSchema }, async ({ path, ctx }) => {
    const principal = signedIn(ctx);
    return trees().listDevice(path.machineId, principal.userId, (projectId) =>
      projectAccess(ctx.db, app, principal, projectId),
    );
  });
  routes.add(
    'wipeDeviceWorktrees',
    { db: 'system', body: wipeWorkingTreesRequestSchema, response: wipeWorkingTreesAnswerSchema, idempotent: false },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      return trees().wipeDevice(path.machineId, principal.userId, body.mode ?? null, (projectId) =>
        projectAccess(ctx.db, app, principal, projectId),
      );
    },
  );
}

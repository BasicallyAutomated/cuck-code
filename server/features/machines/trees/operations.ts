/**
 * The working trees' operations as the AI tools reach them (devices D8, ../worktrees-tool-port.ts): the same tree
 * service calls the routes make (./routes.ts), with the same project and device checks, as one person. They run on the
 * app's handle like the routes' system scope: the tree service waits for git and devices between its queries, which a
 * transaction held around a call would block.
 */
import { createWorkingTreeRequestSchema } from '../../../../src/api/worker/http/worktrees.ts';
import { HttpError } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';
import type { WorktreeOperations } from '../worktrees-tool-port.ts';
import { projectAccess } from './routes.ts';
import type { TreeService } from './service.ts';

export function worktreeOperationsFor(app: AppServices, trees: TreeService): WorktreeOperations {
  const mustRead = async (principal: Parameters<WorktreeOperations['listProject']>[0], projectId: string) => {
    const access = await projectAccess(app.db, app, principal, projectId);
    if (access === null) throw new HttpError('not_found', 'The project does not exist.');
    return access;
  };
  return {
    listProject: async (principal, projectId) => trees.listProject(await mustRead(principal, projectId)),
    listDevice: (principal, machineId) =>
      trees.listDevice(machineId, principal.userId, (projectId) => projectAccess(app.db, app, principal, projectId)),
    wipeTree: async (principal, projectId, treeId, request) =>
      trees.wipeOne(await mustRead(principal, projectId), principal.userId, treeId, request.mode ?? null),
    // The route's body check too (a tool's arguments are the model's): a branch git and the panel would accept.
    createTree: async (principal, projectId, request) => {
      const checked = createWorkingTreeRequestSchema.safeParse(request);
      if (!checked.success)
        throw new HttpError('validation', checked.error.issues.map((issue) => issue.message).join('; '));
      return trees.create(await mustRead(principal, projectId), principal.userId, checked.data);
    },
  };
}

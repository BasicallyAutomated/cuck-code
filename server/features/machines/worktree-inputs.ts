/**
 * A project's LOCAL INPUTS (devices D7): the gitignored paths its working trees need (original assets
 * under `RawAssets/`, say, or generated `games/**\/disc` folders), declared on the project (`code_worktree_inputs`,
 * ./migrations/0009) and provided on each device from a source folder that device keeps itself.
 *
 *   GET   /v1/code/projects/:projectId/worktree-inputs   the project's `read`; `canChange` = its `work`
 *   PATCH /v1/code/projects/:projectId/worktree-inputs   the project's `work`; the whole list (a replace)
 *
 * The hub is a device too (D3): a tree made on the hub (`git worktree add` under WORKTREES_ROOT, ./trees/service.ts
 * create) gets its inputs through `linkInputsIntoHubTree`, which reads the declared list here and the hub's OWN
 * source from the same per-device file a worker keeps (packages/cli/src/worker/tree-inputs.ts, set with
 * `{command} tree inputs set` as the account the engine runs as). A worker's `tree.create` takes the declared list as
 * `inputs` orders (`treeInputOrders`). Never fatal: what a device cannot provide comes back in `missing`.
 */
import type { Kysely } from 'kysely';
import {
  isWorktreeInputPath,
  MAX_WORKTREE_INPUTS,
  type WorkingTreeInputsState,
  type WorktreeInputMode,
  type WorktreeInputs,
} from '../../../src/api/contract/index.ts';
import type { TreeInputOrder } from '../../../packages/tool-host/src/protocol/worker-trees.ts';
import { linkTreeInputs } from '../../../packages/tool-host/src/node/tree-inputs.ts';
import { loadTreeInputs, sourceOf, workerDirOf } from '../../../packages/cli/src/worker/tree-inputs.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { validation } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { updateWorktreeInputsRequestSchema, worktreeInputsSchema } from '../../../src/api/worker/http/worktrees.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type WorktreeInputsTables = {
  code_worktree_inputs: {
    project_id: string;
    paths: unknown;
    updated_by: string | null;
    updated_at: Date;
  };
};

const inputsDb = (db: Kysely<CoreTables>) => db.$extendTables<WorktreeInputsTables>();

const pathsOf = (value: unknown): readonly string[] => {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
  return Array.isArray(parsed)
    ? parsed.filter((each): each is string => typeof each === 'string' && isWorktreeInputPath(each))
    : [];
};

/** The project's declared inputs (none: an empty list). Read in whatever scope the caller holds. */
export async function declaredInputs(db: Kysely<CoreTables>, projectId: string): Promise<readonly string[]> {
  const row = await inputsDb(db)
    .selectFrom('code_worktree_inputs')
    .select('paths')
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  return row === undefined ? [] : pathsOf(row.paths);
}

/** The list as stored: trimmed, without repeats, each a safe repository path, at most MAX_WORKTREE_INPUTS. */
export function cleanInputPaths(paths: readonly string[]): readonly string[] {
  const cleaned = [...new Set(paths.map((path) => path.trim().replace(/\/+$/, '')))].filter((path) => path !== '');
  const bad = cleaned.find((path) => !isWorktreeInputPath(path));
  if (bad !== undefined)
    throw validation(`"${bad}" is not a path inside the repository (relative, no "..", never .git).`);
  if (cleaned.length > MAX_WORKTREE_INPUTS) throw validation(`At most ${String(MAX_WORKTREE_INPUTS)} local inputs.`);
  return cleaned;
}

async function setDeclaredInputs(
  db: Kysely<CoreTables>,
  projectId: string,
  paths: readonly string[],
  userId: string,
  now: Date,
): Promise<void> {
  const json = JSON.stringify(paths);
  await inputsDb(db)
    .insertInto('code_worktree_inputs')
    .values({ project_id: projectId, paths: json, updated_by: userId, updated_at: now })
    .onConflict((conflict) =>
      conflict.column('project_id').doUpdateSet({ paths: json, updated_by: userId, updated_at: now }),
    )
    .execute();
}

/** Whether the caller may change the project's tree (its `work`), without throwing. */
async function mayWork(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Parameters<typeof openForCode>[2],
  projectId: string,
) {
  return openForCode(db, services, principal, projectId, 'work').then(
    () => true,
    () => false,
  );
}

/** The two routes (registered by the machines module, which owns the machinesApi endpoints). */
export function worktreeInputsRoutes(routes: Routes, app: AppServices): void {
  routes.add(
    'getWorktreeInputs',
    { response: worktreeInputsSchema },
    async ({ path, ctx }): Promise<WorktreeInputs> => {
      const principal = signedIn(ctx);
      const project = await openForCode(ctx.db, app, principal, path.projectId, 'read');
      return {
        projectId: project.id,
        paths: await declaredInputs(ctx.db, project.id),
        canChange: await mayWork(ctx.db, app, principal, project.id),
      };
    },
  );
  routes.add(
    'updateWorktreeInputs',
    { body: updateWorktreeInputsRequestSchema, response: worktreeInputsSchema },
    async ({ path, body, ctx }): Promise<WorktreeInputs> => {
      const principal = signedIn(ctx);
      const project = await openForCode(ctx.db, app, principal, path.projectId, 'work');
      const paths = cleanInputPaths(body.paths);
      await setDeclaredInputs(ctx.db, project.id, paths, principal.userId, app.now());
      return { projectId: project.id, paths, canChange: true };
    },
  );
}

/** The declared inputs as a worker's `tree.create` orders (protocol 1.5 `inputs`); `none` sends none. */
export function treeInputOrders(paths: readonly string[], mode: WorktreeInputMode): readonly TreeInputOrder[] {
  return mode === 'none' ? [] : paths.map((path) => ({ path, mode }));
}

/**
 * Provides a NEW hub tree's inputs (D7) from the hub's own source for the project: call it right after the tree is
 * made, before it is registered, and store the answer as the row's `inputs` (null when the project declares none).
 * Never throws for a gap.
 */
export async function linkInputsIntoHubTree(input: {
  readonly db: Kysely<CoreTables>;
  readonly projectId: string;
  readonly treeDir: string;
  readonly mode: WorktreeInputMode;
  /** The hub's per-device folder (default: the engine account's, `<config dir>/worker`). */
  readonly workerDir?: string;
}): Promise<WorkingTreeInputsState | null> {
  const declared = await declaredInputs(input.db, input.projectId);
  if (declared.length === 0) return null;
  if (input.mode === 'none') return { linked: [], missing: [...declared] };
  const stored = await loadTreeInputs(input.workerDir ?? workerDirOf(process.env));
  return linkTreeInputs({
    treeDir: input.treeDir,
    inputs: declared,
    source: sourceOf(stored, input.projectId),
    mode: input.mode,
  });
}

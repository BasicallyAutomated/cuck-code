/**
 * The git endpoints (A1.13): status, diff, commit, the log, branches. Each is the tool host's git tool, and the tool
 * host's git runs IN THE SANDBOX (./sandbox-execution.ts): a repository's config can name programs to run
 * (`core.fsmonitor`, filters, hooks), so git never touches a project on the hub. Commits skip the repository's hooks
 * unless the project turns `runGitHooks` on; refs that could be options are refused by the dispatcher.
 *
 * A branch change is written to the project's row (`CodeProject.branch`) and announced as `code.files.changed`.
 */
import type { Kysely } from 'kysely';
import type {
  CodeCommitQuery,
  CursorPage,
  GitBranchListOutput,
  GitBranchOutput,
  GitCommit,
  GitCommitOutput,
  GitDiffOutput,
  GitStatusOutput,
} from '../../../src/api/contract/index.ts';
import { arraySequence, paginate } from '../../../src/mocks/paginate.ts';
import type { ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { projectsDb } from './projects-repo.ts';
import { runTool } from './tools.ts';
import type { OpenProject } from './workspace.ts';

/** How far back the log pages (git's own cap for one call). */
const LOG_WINDOW = 200;

export const gitStatus = (host: ToolHost): Promise<GitStatusOutput> => runTool(host, 'git.status', {});

export const gitDiff = (
  host: ToolHost,
  query: { readonly path?: string; readonly staged?: boolean },
): Promise<GitDiffOutput> =>
  runTool(host, 'git.diff', {
    ...(query.path === undefined ? {} : { path: query.path }),
    ...(query.staged === undefined ? {} : { staged: query.staged }),
  });

export function commit(
  host: ToolHost,
  body: { readonly message: string; readonly paths?: readonly string[] },
): Promise<GitCommitOutput> {
  if (body.message.trim() === '') throw validation('A commit needs a message.');
  return runTool(host, 'git.commit', {
    message: body.message,
    ...(body.paths === undefined ? {} : { paths: body.paths }),
  });
}

/** The log, oldest first within each page (the contract's order), newest page first; within the last 200 commits. */
export async function listCommits(host: ToolHost, query: CodeCommitQuery): Promise<CursorPage<GitCommit>> {
  const log = await runTool(host, 'git.log', {
    limit: LOG_WINDOW,
    ...(query.path === undefined ? {} : { path: query.path }),
  });
  const ascending = [...log.commits].reverse();
  const positions = new Map(ascending.map((entry, index) => [entry.sha, index]));
  const result = paginate(
    arraySequence(ascending, (entry) => [positions.get(entry.sha) ?? 0]),
    {
      limit: query.limit,
      ...(query.before === undefined ? {} : { before: query.before }),
      ...(query.after === undefined ? {} : { after: query.after }),
    },
  );
  if (!result.ok) throw validation(result.problem === 'limit' ? 'The limit must be at least 1.' : 'Malformed cursor.');
  return result.page;
}

export const listBranches = (host: ToolHost): Promise<GitBranchListOutput> => runTool(host, 'git.branch.list', {});

async function branchChanged(
  db: Kysely<CoreTables>,
  services: AppServices,
  project: OpenProject,
  branch: string | null,
  userId: string,
): Promise<void> {
  await projectsDb(db)
    .updateTable('code_projects')
    .set({ branch, updated_at: services.now() })
    .where('id', '=', project.id)
    .execute();
  await services.hooks.publishRealtime(
    db,
    { users: [userId] },
    { type: 'code.files.changed', projectId: project.id, paths: [] },
  );
}

export async function createBranch(
  db: Kysely<CoreTables>,
  services: AppServices,
  host: ToolHost,
  project: OpenProject,
  userId: string,
  body: { readonly name: string; readonly from?: string; readonly switch?: boolean },
): Promise<GitBranchOutput> {
  const created = await runTool(host, 'git.branch.create', {
    name: body.name,
    ...(body.from === undefined ? {} : { from: body.from }),
    ...(body.switch === undefined ? {} : { switch: body.switch }),
  });
  if (body.switch === true) await branchChanged(db, services, project, created.name, userId);
  return created;
}

export async function switchBranch(
  db: Kysely<CoreTables>,
  services: AppServices,
  host: ToolHost,
  project: OpenProject,
  userId: string,
  name: string,
): Promise<GitBranchOutput> {
  const switched = await runTool(host, 'git.branch.switch', { name });
  await branchChanged(db, services, project, switched.name, userId);
  return switched;
}

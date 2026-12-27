/**
 * The world of tests-first mode on this app (A5.10): the real `TestsFirstPorts` over the session's worktree (its
 * project folder, where its tools write) and the project's background test jobs (A2.22, ../test-runs).
 *
 *  - `runTests`: each test file is a background job of its own on a SNAPSHOT of the tree as it is now (uncommitted
 *    edits included: a checkpoint commit checked out in a worktree of its own, ../lanes/tool-ports.ts ›
 *    `projectTestJobs`), placed on a machine, cached by tree and command; a job's counts are that file's counts. The
 *    command is the project's test command with the file appended (../done-definitions/runner.ts › `jobCommand`), or,
 *    when the project names none, the file's own package runner (../test-runs/commands.ts).
 *  - `hashes`: each file's content as it is in the worktree, SHA-256; a missing file (or one outside the tree) is left out.
 *  - `changedPaths`: every path whose content differs from the base, the tree when the mode was switched on (a
 *    checkpoint commit of it, kept on the row), untracked files included, the project data folder left out.
 */
import { createHash } from 'node:crypto';
import type { TestRunResult } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode, type OpenProject } from '../code/workspace.ts';
import { jobCommand, worktreeWorkspace } from '../done-definitions/runner.ts';
import { projectTestJobs, treeCheckpoint } from '../lanes/tool-ports.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { maySeeSessionsOf } from '../sessions/session-access.ts';
import { sessionsDb } from '../sessions/store.ts';
import type { TestsFirstPorts } from './service.ts';
import type { TestsFirstRows } from './store.ts';

export const scopeOf = (principal: Principal) => ({ userId: principal.userId, orgId: principal.org?.id ?? null });

/**
 * The session's own row, its person and its project, when the caller may reach it (../sessions/session-access.ts:
 * its project is one they may open, or it is their own projectless chat); anyone else's is `not_found`.
 */
export async function sessionOwnerOf(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<{ readonly userId: string; readonly projectId: string }> {
  if (!isUuid(sessionId)) throw notFound('The session');
  const row = await withTenant(services.db, scopeOf(principal), (trx) =>
    sessionsDb(trx)
      .selectFrom('agent_sessions')
      .select(['user_id', 'project_id'])
      .where('id', '=', sessionId)
      .executeTakeFirst(),
  );
  if (row === undefined || !(await maySeeSessionsOf(services, principal, row.project_id))) {
    throw notFound('The session');
  }
  return { userId: row.user_id, projectId: row.project_id };
}

/** The session's project, opened for work (its folder is the session's worktree). */
export async function sessionProject(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<OpenProject> {
  const { projectId } = await sessionOwnerOf(services, principal, sessionId);
  return withTenant(services.db, scopeOf(principal), (trx) => openForCode(trx, services, principal, projectId, 'work'));
}

/** The tree of `project`'s folder as it is now, as a checkpoint commit (its own index: the folder is untouched). */
export const treeNow = (services: AppServices, project: OpenProject, label: string): Promise<string> =>
  treeCheckpoint(services, project)(project.dir, label);

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

export function sessionTestsFirstPorts(
  services: AppServices,
  principal: Principal,
  rows: Pick<TestsFirstRows, 'row'>,
): TestsFirstPorts {
  const dataFolder = `${services.config.PROJECT_FOLDER}/`;
  return {
    async runTests(sessionId, paths) {
      const project = await sessionProject(services, principal, sessionId);
      const tests = await projectTestJobs(services, project);
      // None named: each file with its package's own runner, planned by the job (../test-runs/commands.ts).
      const command = project.settings.testCommand;
      return Promise.all(
        paths.map(async (path): Promise<TestRunResult> => {
          const job = await tests.start({
            projectId: project.id,
            sessionId,
            laneId: null,
            worktree: project.dir,
            branch: 'HEAD',
            base: 'HEAD',
            ...jobCommand(command, [path], 0),
            targeted: false,
            label: `tests first: ${path}`,
          });
          const view = await tests.settled(job.id);
          const summary = view.summary;
          const crashed = view.status === 'error' || view.status === 'cancelled' || summary === null;
          return {
            path,
            total: summary?.total ?? 0,
            passed: summary?.passed ?? 0,
            failed: summary?.failed ?? 0,
            crashed,
          };
        }),
      );
    },
    async hashes(sessionId, paths) {
      const project = await sessionProject(services, principal, sessionId);
      const tree = worktreeWorkspace(project.dir);
      const signal = new AbortController().signal;
      const found = await Promise.all(
        paths.map(async (path) => {
          const text = await tree.read(path, signal).catch(() => null);
          return text === null ? null : ([path, sha256(text)] as const);
        }),
      );
      return Object.fromEntries(found.filter((entry) => entry !== null));
    },
    async changedPaths(sessionId) {
      const project = await sessionProject(services, principal, sessionId);
      const git = await laneWorkspacesOf(services).git(project, null);
      const base = (await rows.row(sessionId))?.baseCommit ?? (await git.resolve('HEAD'));
      if (base === null) return [];
      const now = await treeNow(services, project, 'tests first: what changed');
      const changed = await git.changedFiles(base, now);
      return changed.filter((path) => !path.startsWith(dataFolder));
    },
    now: () => services.now().getTime(),
  };
}

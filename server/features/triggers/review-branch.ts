/**
 * A branch ready for review (A2b.5's output): a new branch at the project's current HEAD (or at what the firing's
 * session committed), made through the git service (CuckGitService, server/features/git) the lanes use, so the
 * protected-branch rules hold and the branch is the project's own. Made once: a branch that already exists is
 * answered as it is (a resumed run never makes a second one).
 */
import type { LedgerContext } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import type { CuckGitService } from '../git/service.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';

export interface ReviewBranchRequest {
  readonly principal: Principal;
  readonly projectId: string;
  readonly branch: string;
  readonly ledger: LedgerContext;
}

export interface ReviewBranchPort {
  create(request: ReviewBranchRequest): Promise<{ readonly branch: string; readonly head: string }>;
}

/** Makes `branch` at HEAD through `git` (an existing branch is answered as it is). */
export async function makeReviewBranch(
  git: CuckGitService,
  branch: string,
  ledger: LedgerContext,
): Promise<{ readonly branch: string; readonly head: string }> {
  const existing = await git.resolve(`refs/heads/${branch}`);
  if (existing !== null) return { branch, head: existing };
  const tree = await git.addWorktree({ branch, base: 'HEAD', ledger, transient: true });
  await git.removeWorktree(tree.path, { force: true });
  return { branch, head: tree.head };
}

export function lanesReviewBranches(services: AppServices): ReviewBranchPort {
  return {
    async create({ principal, projectId, branch, ledger }) {
      const project = await withTenant(
        services.db,
        { userId: principal.userId, orgId: principal.org?.id ?? null },
        (trx) => openForCode(trx, services, principal, projectId, 'work'),
      );
      const git = await laneWorkspacesOf(services).git(project, {
        name: principal.displayName,
        email: principal.email,
      });
      return makeReviewBranch(git, branch, ledger);
    },
  };
}

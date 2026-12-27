/**
 * How a request gets its Best-of-N service (A5.9): per request, for the caller, over the project's lanes.
 *
 *   store     the database store (./store-db.ts) in the caller's tenant transaction
 *   lanes     the project's lanes service (../lanes/workspace.ts: one per project per app)
 *   agents    each attempt a session of the caller's on its lane (./agents.ts)
 *   verifier  the definition of done through the host's command port on the lane's tree (./verifier-port.ts)
 *   branches  the losers' branches deleted through the git service (`deleteBranch`)
 *   budget    the project's check budget (./budget.ts)
 *
 * `setBestOfNSeams` (tests only) swaps any of these: the proof's lanes over a local repository (the hub's lanes run git
 * in the project's sandbox), a command port on this machine, and each mutant.
 */
import type { DoneCommandPort } from '../../../packages/agent-runtime/src/verifier/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import type { OpenProject } from '../code/workspace.ts';
import { testJobCommands, type TaskTree } from '../done-definitions/runner.ts';
import type { CuckGitService } from '../git/service.ts';
import { harnessFilesFor } from '../knowledge/files.ts';
import type { LaneService } from '../lanes/service.ts';
import { projectTestJobs } from '../lanes/tool-ports.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { sessionAttemptAgents } from './agents.ts';
import { checkBudgetBestOfN } from './budget.ts';
import { BestOfNService } from './service.ts';
import { DbBestOfNStore, type BestOfNScope } from './store-db.ts';
import type { AttemptAgentPort, BranchRemoverPort, BestOfNStore, CheckBudgetPort } from './types.ts';
import { hostVerifierPort } from './host-verifier.ts';

/** The losers' branches, deleted through the git service once their trees are gone. */
export const gitBranchRemover = (git: Pick<CuckGitService, 'deleteBranch'>): BranchRemoverPort => ({
  async remove(branch) {
    await git.deleteBranch(branch);
  },
});

export interface BestOfNSeams {
  readonly Service?: typeof BestOfNService;
  readonly lanes?: (project: OpenProject) => Promise<LaneService>;
  readonly store?: (services: AppServices, scope: BestOfNScope) => BestOfNStore;
  readonly budget?: (services: AppServices, scope: BestOfNScope) => CheckBudgetPort;
  readonly branches?: (git: CuckGitService) => BranchRemoverPort;
  readonly agents?: (services: AppServices, principal: Principal, lanes: LaneService) => AttemptAgentPort;
  readonly commands?: (project: OpenProject) => (tree: TaskTree) => Promise<DoneCommandPort>;
  /** How long the attempts that were not picked are kept (default: the service's hour). */
  readonly graceMs?: number;
}

const seams = new WeakMap<AppServices, BestOfNSeams>();

/** Tests: run Best-of-N on these parts instead (null: the real ones again). */
export function setBestOfNSeams(services: AppServices, next: BestOfNSeams | null): void {
  if (next === null) seams.delete(services);
  else seams.set(services, next);
}

/** The project's invariants (its knowledge), read through the harness host and closed after. */
function invariantsOf(services: AppServices, principal: Principal) {
  return async (projectId: string, signal: AbortSignal) => {
    const files = harnessFilesFor(services, principal, projectId);
    if (files === null) return [];
    try {
      return await files.knowledge.invariants(projectId, signal);
    } finally {
      await files.close();
    }
  };
}

/** The host's command port: the project's background test jobs (its sandbox), run on the attempt's tree. */
const hostCommands =
  (services: AppServices, project: OpenProject) =>
  async (tree: TaskTree): Promise<DoneCommandPort> =>
    testJobCommands(
      await projectTestJobs(services, project),
      () => Promise.resolve(tree),
      () => services.now().getTime(),
    );

export const scopeOf = (principal: Principal): BestOfNScope => {
  if (principal.org === null) throw validation('Pick an organisation first.');
  return { userId: principal.userId, orgId: principal.org.id };
};

export async function bestOfNFor(
  services: AppServices,
  principal: Principal,
  project: OpenProject,
): Promise<BestOfNService> {
  const seam = seams.get(services) ?? {};
  const scope = scopeOf(principal);
  const lanes = await (seam.lanes?.(project) ??
    laneWorkspacesOf(services)
      .lanes(project)
      .then((found) => found.lanes));
  const Service = seam.Service ?? BestOfNService;
  return new Service({
    store: seam.store?.(services, scope) ?? new DbBestOfNStore(services, scope),
    lanes,
    agents: seam.agents?.(services, principal, lanes) ?? sessionAttemptAgents({ services, principal, lanes }),
    verifier: hostVerifierPort({
      services,
      git: lanes.git,
      commands: seam.commands?.(project) ?? hostCommands(services, project),
      // None named: the tree's own runner, planned by each test job (../test-runs/commands.ts).
      defaultTestCommand: project.settings.testCommand,
      invariants: invariantsOf(services, principal),
    }),
    branches: seam.branches?.(lanes.git) ?? gitBranchRemover(lanes.git),
    budget: seam.budget?.(services, scope) ?? checkBudgetBestOfN(services, scope),
    now: () => services.now().getTime(),
    ...(seam.graceMs === undefined ? {} : { graceMs: seam.graceMs }),
  });
}

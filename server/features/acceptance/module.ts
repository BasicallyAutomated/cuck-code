/**
 * The long-horizon harness's server half (round two, HORIZON, A5.46; docs/architecture/long-horizon.md): a project's
 * acceptance list (`.cuck/acceptance.json` plus the server's own records) and the file-state ledger's table.
 *
 *   getCodeAcceptance             the list, each item's state and last run, the spec, the proposals (read)
 *   acceptCodeAcceptanceProposal  a person accepts the agent's proposed change: the file is written (work)
 *   dropCodeAcceptanceProposal    a person drops it (work)
 *
 *   ./service.ts    the rules (approved criteria, runs, proposals)   ./host.ts   the tree and how a verify runs
 *   ./tool-port.ts  the agent's tools (get_acceptance, mark_passing, propose_acceptance_change)
 *   ./file-state.ts the file-state ledger over code_file_state (the session wiring's FileStatePort)
 *
 * Every route runs on the app's own handle, never a request transaction (a verify may run for minutes; SQLite has one
 * connection: L.7). Removing it: this folder, its lines in ../index.ts and ../tools/index.ts, and its uses in
 * ../quality/lanes/horizon.ts.
 */
import { codeAcceptanceViewSchema } from '../../../src/api/worker/http/acceptance.ts';
import type { CodeAcceptanceView } from '../../../src/api/contract/index.ts';
import { HttpError } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { orphanedProjectIds, removeProjectRows, removedAnswer, type ProjectTable } from '../code/project-rows.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { acceptanceContext } from './host.ts';
import {
  acceptanceState,
  decide,
  proposalSession,
  proposals,
  type AcceptanceContext,
  type ProposalView,
} from './service.ts';

async function mayDecide(services: AppServices, principal: Principal, projectId: string): Promise<boolean> {
  try {
    await openForCode(services.db, services, principal, projectId, 'work');
    return true;
  } catch (error) {
    if (error instanceof HttpError && error.code === 'forbidden') return false;
    throw error;
  }
}

const criteriaView = (item: ProposalView['change']['add'][number]) => ({
  id: item.id,
  title: item.title,
  verify:
    'command' in item.verify
      ? { kind: 'command' as const, value: item.verify.command }
      : { kind: 'check' as const, value: item.verify.check },
});

/** The panel's view of the list. */
export async function acceptanceView(ctx: AcceptanceContext, canDecide: boolean): Promise<CodeAcceptanceView> {
  const state = await acceptanceState(ctx);
  return {
    projectId: ctx.projectId,
    path: '.cuck/acceptance.json',
    exists: state.list.exists,
    error: state.list.error,
    enforced: ctx.enforced,
    init: state.adopted?.init ?? state.list.file.init,
    smoke: state.adopted?.smoke ?? state.list.file.smoke,
    commandsChanged:
      state.adopted !== null &&
      state.list.exists &&
      (state.adopted.init !== state.list.file.init || state.adopted.smoke !== state.list.file.smoke),
    items: state.items.map((item) => ({
      id: item.id,
      title: item.title,
      verify: { kind: item.verifyKind, value: item.verifyValue },
      state: item.state,
      approved: item.approved,
      lastRun: item.lastRun,
    })),
    counts: state.counts,
    spec: state.spec,
    specChanged: state.specChanged,
    proposals: (await proposals(ctx)).map((proposal) => ({
      id: proposal.id,
      reason: proposal.reason,
      add: proposal.change.add.map(criteriaView),
      change: proposal.change.change.map(criteriaView),
      remove: proposal.change.remove,
      init: proposal.change.init === undefined ? null : { value: proposal.change.init },
      smoke: proposal.change.smoke === undefined ? null : { value: proposal.change.smoke },
      status: proposal.status,
      sessionId: proposal.sessionId,
      proposedAt: proposal.proposedAt,
      decidedAt: proposal.decidedAt,
    })),
    canDecide,
  };
}

const decideLimit = { bucket: 'code.acceptance.decide', limit: 240, windowSeconds: 3600 } as const;

/** Its tables that name a project: let go of when the project is deleted, and swept at boot for orphans. */
const ACCEPTANCE_PROJECT_TABLES: readonly ProjectTable[] = [
  ['code_file_state', 'project_id'],
  ['code_acceptance_writes', 'project_id'],
  ['code_acceptance_lists', 'project_id'],
  ['code_acceptance_proposals', 'project_id'],
  ['code_acceptance_runs', 'project_id'],
  ['code_acceptance_items', 'project_id'],
];

export const acceptanceModule = defineModule({
  id: 'acceptance',
  migrations: new URL('./migrations/', import.meta.url),
  hooks: {
    releaseProject: async (projectId, services) =>
      removedAnswer('acceptance', await removeProjectRows(services.db, ACCEPTANCE_PROJECT_TABLES, [projectId])),
  },
  afterMigrate: async (services) => {
    const orphans = await orphanedProjectIds(services.db, ACCEPTANCE_PROJECT_TABLES);
    if (orphans.length === 0) return;
    const removed = await removeProjectRows(services.db, ACCEPTANCE_PROJECT_TABLES, orphans);
    services.log.info({ module: 'acceptance', projects: orphans.length, removed }, 'removed rows of deleted projects');
  },
  routes(routes, services) {
    const local = { db: 'system' } as const;
    routes.add('getCodeAcceptance', { ...local, response: codeAcceptanceViewSchema }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      // A person reading the panel adopts the list as it stands (the first time; ./service.ts).
      const { ctx: list } = await acceptanceContext(services, principal, path.projectId, 'read', null, 'person');
      return acceptanceView(list, await mayDecide(services, principal, path.projectId));
    });
    for (const [name, answer] of [
      ['acceptCodeAcceptanceProposal', 'accept'],
      ['dropCodeAcceptanceProposal', 'drop'],
    ] as const) {
      routes.add(
        name,
        { ...local, response: codeAcceptanceViewSchema, rateLimit: decideLimit },
        async ({ path, ctx }) => {
          const principal = signedIn(ctx);
          const { ctx: list } = await acceptanceContext(services, principal, path.projectId, 'work', null, 'person');
          // Accepted into the proposing session's tree (its lane's worktree), and the project's folder too.
          const sessionId = await proposalSession(list, path.proposalId);
          const { ctx: proposing } =
            sessionId === null
              ? { ctx: list }
              : await acceptanceContext(services, principal, path.projectId, 'work', sessionId, 'person');
          await decide(proposing, path.proposalId, answer, principal.userId, [list.tree]);
          return acceptanceView(list, true);
        },
      );
    }
  },
});

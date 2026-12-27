/**
 * A project's acceptance list's mock fragment (round two, HORIZON, A5.46): serves src/mocks/acceptance.mock.ts and
 * keeps each answer per project, so the panel reads it back: accepting a proposal adds its items as failing and
 * approved, dropping one only closes it.
 */
import type { acceptanceApi, CodeAcceptanceItem, CodeAcceptanceView } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { ACCEPTANCE_PROPOSAL_NOT_FOUND, createAcceptanceMocks } from '../../../mocks/acceptance.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

const counted = (items: readonly CodeAcceptanceItem[]): CodeAcceptanceView['counts'] => ({
  total: items.length,
  passing: items.filter((item) => item.state === 'passing').length,
  failing: items.filter((item) => item.state === 'failing' || item.state === 'missing').length,
  unverified: items.filter((item) => item.state === 'unverified').length,
  unapproved: items.filter((item) => item.state === 'unapproved').length,
  missing: items.filter((item) => item.state === 'missing').length,
});

export const createAcceptanceMock: MockFeature<typeof acceptanceApi> = (mock) => {
  const data = mock.data.endpoints;
  const changed = new Map<string, CodeAcceptanceView>();
  const current = (projectId: string, mode: 'serve' | 'empty'): CodeAcceptanceView => {
    mock.code?.requireProject(projectId);
    return (
      changed.get(projectId) ??
      (mode === 'empty'
        ? { ...data.getCodeAcceptance.empty, projectId }
        : { ...data.getCodeAcceptance.populated, projectId })
    );
  };
  const answer = (projectId: string, proposalId: string, accept: boolean): CodeAcceptanceView => {
    const view = current(projectId, 'serve');
    const proposal = view.proposals.find((candidate) => candidate.id === proposalId);
    if (proposal === undefined) throw new ApiFailure(ACCEPTANCE_PROPOSAL_NOT_FOUND.error);
    if (proposal.status !== 'pending') return view;
    const removed = new Set(proposal.remove);
    const changedIds = new Map(proposal.change.map((item) => [item.id, item]));
    const fresh = (item: (typeof proposal.add)[number]): CodeAcceptanceItem => ({
      ...item,
      state: 'failing',
      approved: true,
      lastRun: null,
    });
    const items = accept
      ? [
          ...view.items
            .filter((item) => !removed.has(item.id))
            .map((item) => {
              const next = changedIds.get(item.id);
              return next === undefined ? item : fresh(next);
            }),
          ...proposal.add.map(fresh),
        ]
      : view.items;
    const next: CodeAcceptanceView = {
      ...view,
      exists: view.exists || accept,
      items,
      counts: counted(items),
      proposals: view.proposals.map((candidate) =>
        candidate.id === proposalId
          ? { ...candidate, status: accept ? 'accepted' : 'dropped', decidedAt: mock.iso() }
          : candidate,
      ),
    };
    changed.set(projectId, next);
    return next;
  };
  return {
    getCodeAcceptance: ({ path }, ctx) =>
      mock.query('getCodeAcceptance', path.projectId, null, ctx, data.getCodeAcceptance, (mode) =>
        current(path.projectId, mode),
      ),
    acceptCodeAcceptanceProposal: ({ path }, ctx) =>
      mock.mutation('acceptCodeAcceptanceProposal', null, ctx, data.acceptCodeAcceptanceProposal, () =>
        answer(path.projectId, path.proposalId, true),
      ),
    dropCodeAcceptanceProposal: ({ path }, ctx) =>
      mock.mutation('dropCodeAcceptanceProposal', null, ctx, data.dropCodeAcceptanceProposal, () =>
        answer(path.projectId, path.proposalId, false),
      ),
    // @gen:handlers
  };
};

/** The acceptance list's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const acceptanceMockFragment: MockFragment<typeof acceptanceApi> = {
  needs: [codeApi],
  data: createAcceptanceMocks,
  handlers: createAcceptanceMock,
};

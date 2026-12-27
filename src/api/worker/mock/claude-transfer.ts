/**
 * Transfer from Claude Code's mock fragment: serves src/mocks/claude-transfer.mock.ts (it holds no data itself). A
 * transfer made here is kept for the session and lists under its project, so the Import choice, the project's
 * Claude Code panel and "Continue from Claude Code" can be walked on the mock. The sample project starts with one.
 * A project the mock does not hold answers not_found, as the engine does (check:backend's unknown-id cases).
 */
import type { ClaudeTransfer, claudeTransferApi } from '../../contract/index.ts';
import { createClaudeTransferMocks, SAMPLE_CLAUDE_TRANSFER } from '../../../mocks/claude-transfer.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createClaudeTransferMock: MockFeature<typeof claudeTransferApi> = (mock) => {
  const created = new Map<string, ClaudeTransfer>();
  const of = (projectId: string): ClaudeTransfer[] => [
    ...[...created.values()].filter((transfer) => transfer.projectId === projectId),
    ...(projectId === SAMPLE_CLAUDE_TRANSFER.projectId ? [SAMPLE_CLAUDE_TRANSFER] : []),
  ];
  const find = (projectId: string, transferId: string): ClaudeTransfer | null =>
    of(projectId).find((transfer) => transfer.id === transferId) ?? null;
  return {
    importClaudeTransfer: ({ path }, ctx) => {
      const variants = mock.data.endpoints.importClaudeTransfer;
      return mock.mutation('importClaudeTransfer', null, ctx, variants, () => {
        mock.code?.requireProject(path.projectId);
        const now = mock.iso();
        const transfer: ClaudeTransfer = {
          ...variants.success,
          id: mock.newId(),
          projectId: path.projectId,
          createdAt: now,
          updatedAt: now,
        };
        created.set(transfer.id, transfer);
        return transfer;
      });
    },
    listClaudeTransfers: ({ path }, ctx) => {
      const variants = mock.data.endpoints.listClaudeTransfers;
      return mock.query('listClaudeTransfers', path.projectId, null, ctx, variants, (mode) => {
        mock.code?.requireProject(path.projectId);
        return mode === 'empty' ? variants.empty : { transfers: of(path.projectId) };
      });
    },
    getClaudeTransfer: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getClaudeTransfer;
      return mock.query('getClaudeTransfer', path.transferId, null, ctx, variants, (mode) => {
        if (mode === 'empty') return variants.empty;
        const transfer = find(path.projectId, path.transferId);
        if (transfer === null) throw new ApiFailure(variants.error.error);
        return transfer;
      });
    },
    listClaudeHandoffs: ({ path }, ctx) => {
      const variants = mock.data.endpoints.listClaudeHandoffs;
      return mock.query('listClaudeHandoffs', path.transferId, null, ctx, variants, (mode) => {
        if (mode === 'empty') return variants.empty;
        if (find(path.projectId, path.transferId) === null) throw new ApiFailure(variants.error.error);
        return {
          handoffs: variants.populated.handoffs.map((handoff) => ({ ...handoff, transferId: path.transferId })),
        };
      });
    },
    listClaudeHistory: ({ path }, ctx) => {
      const variants = mock.data.endpoints.listClaudeHistory;
      return mock.query('listClaudeHistory', path.transferId, null, ctx, variants, (mode) => {
        if (mode === 'empty') return variants.empty;
        if (find(path.projectId, path.transferId) === null) throw new ApiFailure(variants.error.error);
        return variants.populated;
      });
    },
    continueFromClaude: ({ path }, ctx) => {
      const variants = mock.data.endpoints.continueFromClaude;
      return mock.mutation('continueFromClaude', null, ctx, variants, () => {
        if (find(path.projectId, path.transferId) === null) throw new ApiFailure(variants.error.error);
        return { ...variants.success, sessionId: mock.newId() };
      });
    },
    // @gen:handlers
  };
};

/** The fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const claudeTransferMockFragment: MockFragment<typeof claudeTransferApi> = {
  data: createClaudeTransferMocks,
  handlers: createClaudeTransferMock,
};

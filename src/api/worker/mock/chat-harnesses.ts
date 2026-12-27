/**
 * The chat harnesses' mock fragment: serves src/mocks/chat-harnesses.mock.ts. The list follows what this session's
 * sign-ins did (an account signed in through the terminal reads `signed-in` from then on); the sign-in terminal is the
 * proxied one, with its link and the code field, and runs no program. The import sources are fixed.
 */
import {
  isChatHarnessId,
  type ChatHarness,
  type ChatHarnessList,
  type ChatHarnessSignInProgress,
  type ChatHarnessSignInState,
  type chatHarnessesApi,
  type ExternalChatHarnessId,
} from '../../contract/index.ts';
import {
  CHAT_HARNESS_ERRORS,
  CODEX_SIGN_IN_PROGRESS_FIELDS,
  SAMPLE_HARNESS_SIGN_IN_TERMINAL,
  signInTerminalProjectId,
} from '../../../mocks/chat-harnesses.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';
import { createChatHarnessesMocks } from '../../../mocks/chat-harnesses.mock.ts';

/** A path's harness id as the contract names it (an unknown one reads as Claude Code's, the mock's only terminal). */
const externalHarness = (id: string): ExternalChatHarnessId =>
  isChatHarnessId(id) && id !== 'cuck-code' ? id : 'claude-code';

export const createChatHarnessesMock: MockFeature<typeof chatHarnessesApi> = (mock) => {
  const data = mock.data.endpoints;
  /** Accounts signed in through this session's terminals. */
  const signedIn = new Set<string>();
  const progress = new Map<string, ChatHarnessSignInProgress>();
  const withSignIns = (list: ChatHarnessList): ChatHarnessList => ({
    harnesses: list.harnesses.map((harness): ChatHarness => ({
      ...harness,
      accounts: harness.accounts.map((account) =>
        signedIn.has(account.id) ? { ...account, state: 'signed-in' as const } : account,
      ),
    })),
  });
  /** The harness's own account (the list's), else `not_found`: a sign-in belongs to an account the harness holds. */
  const requireAccount = (harnessId: string, accountId: string): void => {
    const known = data.listChatHarnesses.populated.harnesses
      .find((harness) => harness.id === harnessId)
      ?.accounts.some((account) => account.id === accountId);
    if (known !== true) throw new ApiFailure(CHAT_HARNESS_ERRORS.accountNotFound.error);
  };
  return {
    listChatHarnesses: (_params, ctx) =>
      mock.query('listChatHarnesses', undefined, null, ctx, data.listChatHarnesses, (mode) =>
        withSignIns(mode === 'empty' ? data.listChatHarnesses.empty : data.listChatHarnesses.populated),
      ),
    getChatHarnessSignIn: ({ path }, ctx) =>
      mock.query('getChatHarnessSignIn', path.accountId, null, ctx, data.getChatHarnessSignIn, (mode) => {
        requireAccount(path.harnessId, path.accountId);
        const base = mode === 'empty' ? data.getChatHarnessSignIn.empty : data.getChatHarnessSignIn.populated;
        const account = data.listChatHarnesses.populated.harnesses
          .find((harness) => harness.id === path.harnessId)
          ?.accounts.find((entry) => entry.id === path.accountId);
        const state: ChatHarnessSignInState['state'] = signedIn.has(path.accountId)
          ? 'signed-in'
          : account?.state === 'signed-in'
            ? 'signed-in'
            : account?.signIn === 'api-key'
              ? 'api-key'
              : 'not-signed-in';
        return { ...base, harness: externalHarness(path.harnessId), accountId: path.accountId, state };
      }),
    openChatHarnessSignInTerminal: ({ path, body }, ctx) =>
      mock.mutation('openChatHarnessSignInTerminal', null, ctx, data.openChatHarnessSignInTerminal, () => {
        requireAccount(path.harnessId, path.accountId);
        const terminal = {
          ...SAMPLE_HARNESS_SIGN_IN_TERMINAL,
          id: mock.newId(),
          projectId: signInTerminalProjectId(path.harnessId, path.accountId),
          cols: body.cols,
          rows: body.rows,
          createdAt: mock.iso(),
        };
        progress.set(terminal.id, {
          ...data.getChatHarnessSignInProgress.populated,
          terminalId: terminal.id,
          accountId: path.accountId,
          action: body.action,
          // Codex signs in by device code: its link and one-time code, nothing to paste back.
          ...(externalHarness(path.harnessId) === 'codex' && body.action === 'sign-in'
            ? CODEX_SIGN_IN_PROGRESS_FIELDS
            : {}),
          ...(body.action === 'sign-out' ? { stage: 'signed-out' as const, url: null, exited: true, exitCode: 0 } : {}),
        });
        if (body.action === 'sign-out') signedIn.delete(path.accountId);
        return terminal;
      }),
    getChatHarnessSignInProgress: ({ path }, ctx) =>
      mock.query(
        'getChatHarnessSignInProgress',
        path.terminalId,
        null,
        ctx,
        data.getChatHarnessSignInProgress,
        (mode) => {
          requireAccount(path.harnessId, path.accountId);
          return (
            progress.get(path.terminalId) ??
            (mode === 'empty' ? data.getChatHarnessSignInProgress.empty : data.getChatHarnessSignInProgress.populated)
          );
        },
      ),
    sendChatHarnessSignInCode: ({ path }, ctx) =>
      mock.mutation('sendChatHarnessSignInCode', null, ctx, data.sendChatHarnessSignInCode, () => {
        requireAccount(path.harnessId, path.accountId);
        signedIn.add(path.accountId);
        const done: ChatHarnessSignInProgress = {
          ...(progress.get(path.terminalId) ?? data.getChatHarnessSignInProgress.populated),
          ...data.sendChatHarnessSignInCode.success,
          terminalId: path.terminalId,
          accountId: path.accountId,
        };
        progress.set(path.terminalId, done);
        return done;
      }),
    closeChatHarnessSignInTerminal: ({ path }, ctx) =>
      mock.mutation('closeChatHarnessSignInTerminal', null, ctx, data.closeChatHarnessSignInTerminal, () => ({
        ...data.closeChatHarnessSignInTerminal.success,
        id: path.terminalId,
      })),
    listHarnessImportSources: (_params, ctx) =>
      mock.query('listHarnessImportSources', undefined, null, ctx, data.listHarnessImportSources, (mode) =>
        mode === 'empty' ? data.listHarnessImportSources.empty : data.listHarnessImportSources.populated,
      ),
    importHarnessChats: (_params, ctx) =>
      mock.mutation('importHarnessChats', null, ctx, data.importHarnessChats, () => data.importHarnessChats.success),
    // @gen:handlers
  };
};

/** The chat harnesses' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const chatHarnessesMockFragment: MockFragment<typeof chatHarnessesApi> = {
  data: createChatHarnessesMocks,
  handlers: createChatHarnessesMock,
};

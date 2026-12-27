/**
 * The generic sign-in endpoints (src/api/contract/chat-harnesses.ts, `…ChatHarnessSignIn…`): one set of routes for
 * every terminal harness, so the page's sign-in card (src/app/ai-accounts/harness/) serves them all. Claude Code's is
 * its existing terminal (../accounts/claude-terminal.ts: `claude auth login` in the account's own folder, proxied);
 * another harness's is its runtime's `signInTerminal` (Codex's from its lane). A harness with no terminal sign-in is
 * refused (`validation`), never silently answered.
 */
import {
  isChatHarnessId,
  type ChatHarnessSignInState,
  type ExternalChatHarnessId,
} from '../../../src/api/contract/index.ts';
import { notFound, validation } from '../../core/errors.ts';
import { claudeSignInState } from '../accounts/claude-launch.ts';
import {
  closeSignInTerminal,
  openSignInTerminal,
  sendSignInCode,
  signInProgress,
} from '../accounts/claude-terminal.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { chatHarnessRuntime, type HarnessSignInProvider } from './registry.ts';

/** A path's harness id, refused unless it is another program's. */
export function externalHarnessOf(id: string): ExternalChatHarnessId {
  if (!isChatHarnessId(id) || id === 'cuck-code') throw notFound('That harness');
  return id;
}

/** Claude Code's terminal sign-in, in the generic shape. */
export const CLAUDE_SIGN_IN: HarnessSignInProvider = {
  async state(asker, accountId): Promise<ChatHarnessSignInState> {
    const state = await claudeSignInState(asker.env, asker.actor, accountId, {
      binary: asker.services.config.CLAUDE_CODE_BINARY,
      root: enginesRoot(asker.services),
    });
    return {
      harness: 'claude-code',
      accountId: state.accountId,
      state: state.state,
      version: state.claudeCodeVersion,
      signInCommand: state.signInCommand,
      configFolder: state.configFolder,
    };
  },
  open: (asker, accountId, body) => openSignInTerminal(asker.services, asker.env, asker.actor, accountId, body),
  progress: (asker, accountId, terminalId) =>
    Promise.resolve(signInProgress(asker.services, asker.actor, accountId, terminalId)),
  sendCode: (asker, accountId, terminalId, body) =>
    sendSignInCode(asker.services, asker.actor, accountId, terminalId, body),
  close: async (asker, accountId, terminalId) =>
    closeSignInTerminal(asker.services, asker.actor, accountId, terminalId),
};

/** The terminal sign-in of `harness`, or a refusal saying it signs in another way. */
export function signInProviderFor(harness: ExternalChatHarnessId): HarnessSignInProvider {
  if (harness === 'claude-code') return CLAUDE_SIGN_IN;
  const runtime = chatHarnessRuntime(harness);
  if (runtime === null) throw validation(`This build has no ${harness} harness yet.`);
  if (runtime.signInTerminal === undefined)
    throw validation(`${runtime.name} has no terminal sign-in: it runs on your API keys (Settings › My AI accounts).`);
  return runtime.signInTerminal;
}

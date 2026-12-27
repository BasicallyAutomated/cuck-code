/**
 * The mock's per-chat Claude account (`getCodeSessionClaudeAccounts`, `updateCodeSession { claudeAccountId }`): what
 * server/features/sessions/claude-account-pick.ts answers, over the sample accounts (src/mocks/code.mock.ts). A chat
 * switched to Claude Code (`setCodeSessionRunsOn { claudeCode: true }`) runs as its pick, else the project's account;
 * one whose account is out answers its next message "ran out" (`model_unavailable`), as the server's does.
 */
import type {
  CodeSession,
  CodeSessionClaudeAccount,
  CodeSessionEngine,
  GetCodeSessionClaudeAccountsResult,
  RegisteredChatHarnessId,
} from '../../contract/index.ts';
import { CLAUDE_CODE_MODELS } from '../../contract/index.ts';
import { codeErrors, SAMPLE_CLAUDE_ACCOUNTS } from '../../../mocks/code.mock.ts';
import {
  SAMPLE_CODEX_MODELS,
  SAMPLE_CODEX_PLAN,
  SAMPLE_OPENCODE_ACCOUNT,
  SAMPLE_OPENCODE_MODELS,
} from '../../../mocks/chat-harnesses.mock.ts';
import { ApiFailure } from '../../errors.ts';

/** The accounts a chat may pick, and the one the project names (the first sample account). */
export function claudeAccountsOf(session: CodeSession): GetCodeSessionClaudeAccountsResult {
  return {
    sessionId: session.id,
    project: SAMPLE_CLAUDE_ACCOUNTS[0] ?? null,
    picked: session.claudeAccountId ?? null,
    accounts: SAMPLE_CLAUDE_ACCOUNTS,
  };
}

/** The account a chat's Claude Code turns run as: its pick, else the project's. */
export function claudeAccountOf(session: CodeSession): CodeSessionClaudeAccount | null {
  const list = claudeAccountsOf(session);
  return list.accounts.find((account) => account.id === list.picked) ?? list.project;
}

/** A pick the chat may not make is refused, as the server refuses it (an account not in its list). */
export function checkClaudePick(session: CodeSession, accountId: string | null): void {
  if (accountId === null) return;
  if (!claudeAccountsOf(session).accounts.some((account) => account.id === accountId))
    throw new ApiFailure(codeErrors.claudePickRefused.error);
}

/** The chat's engine while it runs on Claude Code here: as its account. */
export function claudeEngineOf(session: CodeSession): CodeSessionEngine {
  const account = claudeAccountOf(session);
  return account === null
    ? { kind: 'refused', reason: codeErrors.claudePickRefused.error.message }
    : { kind: 'claude-code', account: { id: account.id, label: account.label }, models: CLAUDE_CODE_MODELS };
}

/** A chat converted to a registered harness here: OpenCode as the sample local account, Codex as the ChatGPT plan. */
export function harnessEngineOf(harness: RegisteredChatHarnessId): CodeSessionEngine {
  if (harness === 'codex') return { kind: 'harness', harness, account: SAMPLE_CODEX_PLAN, models: SAMPLE_CODEX_MODELS };
  return { kind: 'harness', harness, account: SAMPLE_OPENCODE_ACCOUNT, models: SAMPLE_OPENCODE_MODELS };
}

/** The account a Claude Code chat's next message cannot run as (it is out); null: it runs. */
export function claudeOutOf(session: CodeSession): CodeSessionClaudeAccount | null {
  const account = claudeAccountOf(session);
  return account?.state === 'out' ? account : null;
}

/** What a reply that ran its account out fails with (the person's pick could not answer; nothing else did). */
export const claudeOutFailure = (): ApiFailure => new ApiFailure(codeErrors.claudeOut.error);

/**
 * Codex registered as a chat harness (../registry.ts): its runtime (./runtime.ts: who it runs as, what it offers),
 * its turn (./turn.ts) with the shared thread store (../../sessions/harness-sessions.ts, harness `codex`) and the
 * shared handoff with its own seen mark, its terminal sign-in (./sign-in.ts), and its import source (./import.ts).
 */
import { claudeHandoffFor, markSeenThrough } from '../../sessions/claude-handoff.ts';
import { harnessResumeIdOf, saveHarnessResumeId } from '../../sessions/harness-sessions.ts';
import type { ChatHarnessRuntime } from '../registry.ts';
import {
  CODEX_CARRIES,
  CODEX_DESCRIPTION,
  CODEX_NAME,
  CODEX_SIGN_IN,
  codexAccountForTurn,
  codexPickableAccounts,
  describeCodex,
} from './runtime.ts';
import { CODEX_SIGN_IN_TERMINAL } from './sign-in.ts';
import { CODEX_HARNESS, CODEX_SEEN, startOnCodex, type CodexHandoff, type CodexThreadStore } from './turn.ts';

/** A chat's Codex thread per account: the shared `engine_harness_sessions`, harness `codex`. */
export const CODEX_THREADS: CodexThreadStore = {
  resumeIdOf: (services, owner, sessionId, accountId) =>
    harnessResumeIdOf(services, owner, sessionId, CODEX_HARNESS, accountId),
  saveResumeId: (services, owner, sessionId, accountId, threadId, modelId) =>
    saveHarnessResumeId(services, owner, sessionId, CODEX_HARNESS, accountId, threadId, modelId),
};

/** What the chat did that Codex has not seen (the shared handoff, Codex's own seen mark). */
export const CODEX_HANDOFF: CodexHandoff = {
  sectionFor: (services, principal, session, options) =>
    claudeHandoffFor(services, principal, session, { ...options, engine: CODEX_SEEN }),
  markSeen: async (services, owner, sessionId, turnId) => {
    await markSeenThrough(services, owner, sessionId, turnId, CODEX_SEEN);
  },
};

export const CODEX_RUNTIME: ChatHarnessRuntime = {
  id: 'codex',
  name: CODEX_NAME,
  description: CODEX_DESCRIPTION,
  signIn: CODEX_SIGN_IN,
  carries: CODEX_CARRIES,
  describe: (asker) => describeCodex(asker),
  accountFor: (asker, _owner, projectId, _modelId, picks) => codexAccountForTurn(asker, projectId, picks),
  pickableAccounts: codexPickableAccounts,
  startTurn: (turn) => startOnCodex(turn, { store: CODEX_THREADS, handoff: CODEX_HANDOFF }),
  signInTerminal: CODEX_SIGN_IN_TERMINAL,
};

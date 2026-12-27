/**
 * A person's `/compact` (2026-11-24): the same compaction a turn does when the history outgrows its budget
 * (packages/agent-runtime/src/compaction/keep.ts), now. One summary of everything but the newest material (by size,
 * the cut possibly inside a turn), journalled and reused by every later turn like an automatic one; the fixed block
 * (system prompt) is untouched, so a vendor's prompt cache keeps hitting. Refused while a reply is running. A session
 * on Claude Code is compacted by Claude Code itself: the page sends `/compact` as a message and `turnMessage`
 * (./claude-turn.ts) passes it through bare; the divider then carries Claude Code's own numbers
 * (../engines/claude-stream.ts › `compact_boundary`, ./relayed-turn.ts).
 */
import type { AgentRuntime } from '@cuckcode/agent-runtime';
import type { CompactCodeSessionResult } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { conflict } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { liveTurnsOf } from './live.ts';
import { runtimeFor, sessionFor } from './service.ts';
import { localEngineOf } from '../engine/local.ts';

const NOTHING: CompactCodeSessionResult = { compacted: false, tokensBefore: 0, tokensAfter: 0, summarisedTurns: 0 };

/** The refusal and the call, apart from the wiring (so a test drives them with a stand-in runtime). */
export async function compactWith(input: {
  readonly runtime: Pick<AgentRuntime, 'compact'>;
  readonly running: boolean;
  readonly sessionId: string;
  readonly focus: string | null;
  readonly signal: AbortSignal;
}): Promise<CompactCodeSessionResult> {
  if (input.running) throw conflict('This session is answering: compact after this reply finishes.');
  const done = await input.runtime.compact(input.sessionId, input.focus, input.signal);
  return done === null ? NOTHING : { compacted: true, ...done };
}

export async function compactSession(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  focus: string | undefined,
  signal: AbortSignal,
): Promise<CompactCodeSessionResult> {
  await sessionFor(services, principal, sessionId);
  const running = liveTurnsOf(services).running(sessionId) !== null;
  // The turn journal is where a summary is kept: only the local engine has one (a session without it never compacts).
  const journal = localEngineOf(services)?.journalFor(sessionId) ?? null;
  const runtime =
    journal === null ? { compact: () => Promise.resolve(null) } : runtimeFor(services, principal, null, { journal });
  return compactWith({
    runtime,
    running,
    sessionId,
    focus: focus === undefined || focus.trim() === '' ? null : focus.trim(),
    signal,
  });
}

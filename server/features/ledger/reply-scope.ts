/**
 * Which reply a model call was made for (2026-11-25).
 *
 * A reply is started inside `withLedgerReply` (../sessions/service.ts › `replyEvents`, ./local-resume.ts): every
 * model call its turn makes, wherever it is made (the Fast router before the turn, the coder steps, the Auto
 * reviewer's checks, the subagents, a compaction, the Claude Code engine's reported cost), runs in that async
 * context. The ledger's one context writer (`contextColumns`, ./repo.ts) then adds the reply's id and the model the
 * person picked for it to the row's `context` JSON, so `GET …/messages/:messageId/calls` (./reply-calls.ts) finds the
 * reply's calls exactly instead of by time. A call whose context names another session is never tagged (the scope
 * belongs to one session), and rows written before this existed carry no tag: those are found by the turn's time
 * window and marked approximate.
 *
 * The tag holds ids only (a reply id, a model id): no prompt, no answer, no key, as every ledger column.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { LedgerContext } from '@cuckcode/agent-runtime';

export interface LedgerReplyScope {
  /** The session the reply runs in: only a context that names it (its own, a subagent's, a reviewer check's) is tagged. */
  readonly sessionId: string;
  /** The reply's id (its run key: the `assistantClientMessageId`, the chat's assistant message id). */
  readonly replyId: string;
  /** The model the person picked for this message (a model id, `auto`), or null for no pick. */
  readonly askedModelId: string | null;
  /**
   * The model the reply's own calls are pinned to (../sessions/hosting.ts › `pinnedRequest`): the person's pick when
   * it is a model, never `auto`; null with no pick, with Auto, or when the person's own setting moves the work (a
   * Claude account's `whenOut: api`). Absent: as null. A pinned call never runs on another model
   * (../accounts/picked-model.ts).
   */
  readonly pinnedModelId?: string | null;
  /**
   * The API account the chat picked per platform for this app's agent (vendor → account id: ../sessions/
   * account-picks.ts), handed to the billing router for the session's calls (../sessions/hosting.ts ›
   * `pinnedRequest`). Absent: none.
   */
  readonly accountPicks?: Readonly<Record<string, string>>;
}

/** What a tagged row's `context` JSON carries beside the agent context (never a column of its own). */
export interface LedgerReplyTag {
  readonly replyId: string;
  readonly askedModelId: string | null;
  /** What the call was for, when its request said (`router`, `compaction`, …: ../engine/model-port.ts › purposeOf). */
  readonly purpose?: string;
}

const scope = new AsyncLocalStorage<LedgerReplyScope>();

/** Runs `fn` (a reply's start: everything its turn goes on to call) with its calls tagged as `reply`'s. */
export function withLedgerReply<T>(reply: LedgerReplyScope, fn: () => T): T {
  return scope.run(reply, fn);
}

/** The reply the current async context works for, or null. */
export function currentLedgerReply(): LedgerReplyScope | null {
  return scope.getStore() ?? null;
}

/**
 * `context` with the current reply's tag added, when there is one for its session; else `context` as it is. A context
 * that already carries a reply id (a test's, a relayed engine's) keeps its own.
 */
export function withReplyTag<C extends LedgerContext>(context: C): C | (C & LedgerReplyTag) {
  const reply = currentLedgerReply();
  if (reply === null || !('sessionId' in context) || context.sessionId !== reply.sessionId) return context;
  if ('replyId' in context) return context;
  return { ...context, replyId: reply.replyId, askedModelId: reply.askedModelId };
}

/** The tag a stored `context` (jsonb: an object on Postgres, a string on SQLite) carries, or null. */
export function replyTagOf(
  stored: unknown,
): Partial<LedgerReplyTag> & { readonly subagentId?: string; readonly kind?: string } {
  const value: unknown = typeof stored === 'string' ? safeParse(stored) : stored;
  if (value === null || typeof value !== 'object') return {};
  const record = value as Record<string, unknown>;
  const text = (key: string): string | undefined => (typeof record[key] === 'string' ? record[key] : undefined);
  const replyId = text('replyId');
  const purpose = text('purpose');
  const subagentId = text('subagentId');
  const kind = text('kind');
  const asked = record['askedModelId'];
  return {
    ...(replyId === undefined ? {} : { replyId }),
    ...(typeof asked === 'string' || asked === null ? { askedModelId: asked } : {}),
    ...(purpose === undefined ? {} : { purpose }),
    ...(subagentId === undefined ? {} : { subagentId }),
    ...(kind === undefined ? {} : { kind }),
  };
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

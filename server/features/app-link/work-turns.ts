/**
 * Reading a session's turn from outside it (P.6, P.7; ./work.ts): whether the turn has ended and what it said. Read
 * through the app's own Code API as the local person (./remote.ts › localApi), the way the hub's ops read sessions, so
 * the sessions' internals are never reached into. Restart-safe: a relaunch reads the saved message.
 */
import type { AppServices } from '../../core/module.ts';
import { localApi } from './remote.ts';

export interface EndedTurn {
  /** `complete`, `stopped` or `error` (a turn a relaunch cut short reads as whatever the session saved). */
  readonly status: string;
  /** What the agent said in the turn (its Markdown). */
  readonly text: string;
}

interface ListedMessage {
  readonly role?: unknown;
  readonly replyId?: unknown;
  readonly status?: unknown;
  readonly content?: unknown;
}

/** The turn's reply when it has ended, or null while it still runs (or is not listed yet). */
export async function endedTurn(services: AppServices, sessionId: string, turnId: string): Promise<EndedTurn | null> {
  const session = await localApi(services, {
    method: 'GET',
    path: `/v1/code/sessions/${encodeURIComponent(sessionId)}`,
  });
  if (session.status === 404) return { status: 'error', text: '' };
  const answering = (session.body as { answeringReplyId?: unknown } | null)?.answeringReplyId;
  if (answering === turnId) return null;
  const listed = await localApi(services, {
    method: 'GET',
    path: `/v1/code/sessions/${encodeURIComponent(sessionId)}/messages`,
    query: { limit: '100' },
  });
  const data = listed.status === 200 ? (listed.body as { data?: unknown } | null)?.data : undefined;
  if (!Array.isArray(data)) return null;
  const reply = (data as readonly ListedMessage[]).find(
    (message) => message.role === 'assistant' && message.replyId === turnId,
  );
  if (reply === undefined || reply.status === 'streaming') return null;
  return {
    status: typeof reply.status === 'string' ? reply.status : 'complete',
    text: typeof reply.content === 'string' ? reply.content : '',
  };
}

export interface TurnWait {
  /** How long to wait between looks, after `tries` looks (a test makes it short). */
  readonly pollMs: (tries: number) => number;
  /** Give up after this long (the turn is then read as it is). */
  readonly timeoutMs: number;
}

/** Waits for the turn to end; null when it did not within the wait (or `signal` ended the wait). */
export async function waitForTurn(
  services: AppServices,
  sessionId: string,
  turnId: string,
  wait: TurnWait,
  signal: AbortSignal,
): Promise<EndedTurn | null> {
  const end = Date.now() + wait.timeoutMs;
  for (let tries = 0; !signal.aborted && Date.now() < end; tries += 1) {
    const ended = await endedTurn(services, sessionId, turnId);
    if (ended !== null) return ended;
    await new Promise((done) => setTimeout(done, wait.pollMs(tries)));
  }
  return null;
}

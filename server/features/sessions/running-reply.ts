/**
 * The reply a session is answering right now, as the two messages a page draws (the person's words and the reply so
 * far): what the newest message page (./message-pages.ts) adds after the saved turns, so a page opened (or reloaded)
 * mid-turn shows the turn, its parts and the card that waits on the person (an edit to accept, a permission to
 * answer), and re-attaches to it by the reply's id (`replyId`, the run key the stream answers under). Without it the
 * list held saved turns only, so a reload during a parked edit drew an empty session that refused every message
 * ("already answering").
 */
import type { Turn } from '@cuckcode/agent-runtime';
import type { Message } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { liveTurnsOf } from './live.ts';
import { asOwner, type SessionOwner } from './store.ts';
import { iso, streamEventsOf, type ReplyStreamState } from './view.ts';

export async function runningReplyMessages(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  savedTurns: number,
): Promise<readonly Message[]> {
  const live = liveTurnsOf(services);
  const runKey = live.running(sessionId);
  if (runKey === null) return [];
  const events = await live.snapshot(owner, runKey);
  const started = events.find((entry) => entry.event.type === 'turn.started')?.event;
  const turnId = started?.type === 'turn.started' ? started.turnId : null;
  const turn = turnId === null ? null : await runningTurn(services, owner, turnId);
  const position = savedTurns * 2 + 2;
  const state: ReplyStreamState = {
    seq: 0,
    parts: [],
    position,
    messageId: runKey,
  };
  let content = '';
  for (const entry of events) {
    for (const event of streamEventsOf(entry.event, state)) if (event.type === 'message.delta') content += event.delta;
  }
  const createdAt = iso(turn?.startedAt ?? services.now().getTime());
  const reply: Message = {
    id: runKey,
    clientMessageId: runKey,
    replyId: runKey,
    conversationId: sessionId,
    role: 'assistant',
    content,
    status: 'streaming',
    position,
    createdAt,
    parts: state.parts,
  };
  if (turn === null) return [reply];
  const user: Message = {
    id: `${turn.id}:in`,
    conversationId: sessionId,
    role: 'user',
    content: turn.input,
    status: 'complete',
    position: position - 1,
    createdAt,
  };
  return [user, reply];
}

/** The running turn's saved record (its input, its start), or null before the runtime saved it. */
async function runningTurn(services: AppServices, owner: SessionOwner, turnId: string): Promise<Turn | null> {
  const row = await asOwner(services, owner, (db) =>
    db.selectFrom('agent_turns').select(['turn']).where('id', '=', turnId).executeTakeFirst(),
  );
  if (row === undefined) return null;
  try {
    return (typeof row.turn === 'string' ? JSON.parse(row.turn) : row.turn) as Turn;
  } catch {
    return null;
  }
}

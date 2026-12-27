/**
 * A question card answered while its reply still runs (owner report, "Chat Two", 2026-12-04): a Claude Code
 * reply that kept going for hours (its background agents) asked. The
 * person's answer went in as a steer (the reply was running), so no later user message ever existed, and the card was
 * saved `pending` for good (agent_turn_events: the card once, `pending`; the same answer as three steers, 17:17, 17:21
 * and 17:35). Every reload re-armed it, and the next card the reply asked was grouped with it.
 *
 * Claims, through the real steer queue (./steers.ts) and the real live registry (./live.ts), read back the way a page
 * reads a reply's saved cards (./cards.ts › cardsOf):
 *
 *  - the steer that lands answers the open card: it goes out again `answered`, with the picked choices, into the
 *    reply's events (so a reload or a replay shows it answered);
 *  - a later card is the only open one, and its answer leaves the first card as it was.
 *
 * Negative control: on the code before this change the card stays `pending` after the steer lands.
 */
import type { Part } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import type { MessagePart, QuestionPart } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { cardsOf } from './cards.ts';
import { LiveTurns, setLiveTurns } from './live.ts';
import { steersOf } from './steers.ts';

const RUN = 'run-1';
const SESSION = 'session-1';
const OWNER = { userId: 'u1', orgId: null };
const quiet = { warn: () => undefined, info: () => undefined, error: () => undefined, debug: () => undefined };

const card = (id: string, question: string, labels: readonly string[], multiple: boolean): QuestionPart => ({
  type: 'question',
  id,
  question,
  options: labels.map((label, index) => ({
    id: `o${String(index + 1)}`,
    label,
    description: null,
    recommended: false,
  })),
  multiple,
  allowText: true,
  askedBy: null,
  status: 'pending',
  answer: null,
});

function world() {
  const services = { log: quiet } as unknown as AppServices;
  const live = new LiveTurns(services, () => Promise.resolve());
  setLiveTurns(services, live);
  live.open(RUN, SESSION, OWNER);
  const steers = steersOf(services);
  const ask = (part: QuestionPart): void => {
    live.emit(RUN, { type: 'part', turnId: RUN, part: part as unknown as Part });
  };
  let sent = 0;
  /** The person's message lands in the running reply (this app's agent takes it before its next call). */
  const answer = (text: string): void => {
    sent += 1;
    steers.add(SESSION, {
      id: `steer-${String(sent)}`,
      text,
      replyId: `next-${String(sent)}`,
      principal: {} as Principal,
      sentAt: Date.now(),
      runKey: RUN,
    });
    expect(steers.take(SESSION, sent)).toHaveLength(1);
  };
  /** The reply's question cards as a page reads them from its saved events. */
  const saved = async (): Promise<QuestionPart[]> =>
    [
      ...(cardsOf((await live.snapshot(OWNER, RUN)).map((entry) => ({ runKey: RUN, event: entry.event }))).get(RUN) ??
        []),
    ]
      .map((part) => part as unknown as MessagePart)
      .filter((part): part is QuestionPart => part.type === 'question');
  // cardsOf files a run's cards under its `turn.started`.
  live.emit(RUN, { type: 'turn.started', turnId: RUN, sessionId: SESSION });
  return { ask, answer, saved };
}

describe('a question card answered by a steer (2026-12-04)', () => {
  it('is saved answered once the steer lands, and a later card is offered alone', async () => {
    const { ask, answer, saved } = world();
    ask(
      card(
        'q1-1',
        'Three existing tests need your OK to change. Which may I update?',
        ['1: personal-project test', '2: Machines tab test', '3: link version pins'],
        true,
      ),
    );
    answer('1: personal-project test, 2: Machines tab test, 3: link version pins');
    expect(await saved()).toEqual([
      expect.objectContaining({
        id: 'q1-1',
        status: 'answered',
        answer: { optionIds: ['o1', 'o2', 'o3'], text: null },
      }),
    ]);

    ask(card('q2-1', 'One more test pins the link version at 2.10. Change it?', ['Yes', 'No'], false));
    expect((await saved()).filter((part) => part.status === 'pending').map((part) => part.id)).toEqual(['q2-1']);
    answer('Yes');
    expect((await saved()).map((part) => [part.id, part.status, part.answer])).toEqual([
      ['q1-1', 'answered', { optionIds: ['o1', 'o2', 'o3'], text: null }],
      ['q2-1', 'answered', { optionIds: ['o1'], text: null }],
    ]);
  });
});

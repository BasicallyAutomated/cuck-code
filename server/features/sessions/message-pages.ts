/**
 * A session's messages a page at a time (`listCodeSessionMessages`), and one message whole (`getCodeSessionMessage`).
 *
 * A long session (2026-11-29: 1,715 turns imported from a Claude Code transcript, replies of 144 tool calls each) sent
 * every one of its newest 100 turns, whole, on each open: 2.1 MB whatever `limit` asked for, and the page then drew all
 * of it. So a page here is bounded twice:
 *
 *  - by count: `limit` messages (two per turn), newest first, keyset-paged on the turn's (`started_at`, `id`) like every
 *    other collection (../../core/db/paging.ts: `before` for older pages, `after` for newer, ascending either way);
 *  - by size: turns are taken from the cursor's side until the page's JSON passes `PAGE_CHARS` (at least one turn), and
 *    the cursor on the far side says where the next page starts.
 *
 * A saved reply's long texts are previews in a page: a tool call's arguments, a tool's result and the model's reasoning
 * longer than `CLIP_OVER` characters carry their first `PREVIEW_CHARS` and `clipped` (the whole text's length).
 * `getCodeSessionMessage` answers the message with every part whole, so nothing is out of reach. The reply still running
 * is never clipped (its stream re-sends it whole).
 *
 * Positions count from 1 across the whole session, as before (two per turn).
 */
import type { Turn } from '@cuckcode/agent-runtime';
import { sql } from 'kysely';
import {
  MAX_PAGE_LIMIT,
  type CursorPage,
  type Message,
  type MessagePart,
  type PageQuery,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { yieldToEventLoop } from '../../core/jobs/yield.ts';
import { cursorOf, cursorValues, type SortKey } from '../../core/db/paging.ts';
import { notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { localEngineOf } from '../engine/local.ts';
import { savedPlacedCards, type PlacedCard } from './cards.ts';
import { foldClaudeSummaries, isClaudeSummary, withoutTurnContext } from './claude-summaries.ts';
import { withCompactions } from './compaction-parts.ts';
import { withCompleteQuestions } from './question-parts.ts';
import { runningReplyMessages } from './running-reply.ts';
import { firstRunsOf, ownerOf, sessionFor, turnRunsOf } from './service.ts';
import { asOwner, type SessionOwner, type SessionsDb } from './store.ts';
import { turnExtras } from './turn-extras.ts';
import { messagesOf } from './view.ts';

/** A page's JSON stops growing past this many characters (one turn always fits, however long). */
export const PAGE_CHARS = 256 * 1024;
/** A text longer than this is a preview in a page. */
export const CLIP_OVER = 600;
/** How much of a clipped text a page carries. */
export const PREVIEW_CHARS = 240;

const KEYS: readonly SortKey[] = [
  { ref: 'started_at', kind: 'timestamp' },
  { ref: 'id', kind: 'uuid' },
];

interface TurnRow {
  readonly id: string;
  readonly started_at: Date;
}

const turnOf = (row: { readonly turn: unknown }): Turn =>
  (typeof row.turn === 'string' ? JSON.parse(row.turn) : row.turn) as Turn;

/** The first `PREVIEW_CHARS` of `text`, never cutting a surrogate pair in two. */
function preview(text: string): string {
  const end = /[\uD800-\uDBFF]/.test(text.charAt(PREVIEW_CHARS - 1)) ? PREVIEW_CHARS - 1 : PREVIEW_CHARS;
  return text.slice(0, end);
}

/** A part as a page carries it: a long call, result or reasoning as its preview (`clipped`: the whole length). */
export function clippedPart(part: MessagePart): MessagePart {
  switch (part.type) {
    case 'tool_call':
      return part.input.length > CLIP_OVER ? { ...part, input: preview(part.input), clipped: part.input.length } : part;
    case 'tool_result':
      return part.output.length > CLIP_OVER
        ? { ...part, output: preview(part.output), clipped: part.output.length }
        : part;
    case 'thinking':
      return part.text.length > CLIP_OVER ? { ...part, text: preview(part.text), clipped: part.text.length } : part;
    default:
      return part;
  }
}

/** A message as a page carries it (`clippedPart` on each part). */
export function clippedMessage(message: Message): Message {
  if (message.parts === undefined) return message;
  const whole = message.parts;
  const parts = whole.map(clippedPart);
  return parts.every((part, index) => part === whole[index]) ? message : { ...message, parts };
}

const sizeOf = (messages: readonly Message[]): number =>
  messages.reduce((total, message) => total + JSON.stringify(message).length, 0);

/** What every turn's messages are made with: the cards each reply showed, the reply ids, the compactions. */
interface Decorations {
  /** A turn's reply's cards, with where it showed them (between which steps). */
  readonly cardsOf: (turnId: string) => Promise<readonly PlacedCard[]>;
  readonly replies: ReadonlyMap<string, string>;
  readonly withCompactions: (messages: readonly Message[]) => readonly Message[];
}

/** The journal records the compaction dividers are placed from (./compaction-parts.ts). */
const COMPACTION_KINDS = ['turn.started', 'rewind', 'restore', 'compaction'] as const;

/**
 * The decorations of a session's turns: a reply's card events are read when its turn is, and only the journal records
 * the compaction dividers need, never a long session's every event and step (2026-12-21: 338 MB of card events and
 * 134 MB of journal per page request in the longest sessions).
 */
async function decorationsOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  /** Each turn's run keys, when the caller has read them already. */
  known?: ReadonlyMap<string, readonly string[]>,
): Promise<Decorations> {
  const runs = known ?? (await turnRunsOf(services, owner, sessionId));
  const replies = firstRunsOf(runs);
  const journal = localEngineOf(services)?.journalFor(sessionId) ?? null;
  const entries = journal === null ? [] : await journal.forSession(sessionId, COMPACTION_KINDS);
  return {
    cardsOf: async (turnId) =>
      (await savedPlacedCards(services, owner, sessionId, runs.get(turnId) ?? [])).get(turnId) ?? [],
    replies,
    withCompactions: (messages) => withCompactions(messages, entries),
  };
}

/** A turn's two messages at its place in the session (`index`: how many saved turns come before it). */
const turnMessages = (
  turn: Turn,
  index: number,
  cards: readonly PlacedCard[],
  decorations: Decorations,
): readonly Message[] => messagesOf(turn, index, cards, decorations.replies.get(turn.id));

/**
 * The session's saved turns: not the one running, not rewound. A cleared turn (./clear.ts) is rewound out of every
 * history but stays in the transcript: the page shows it, and the client keeps it behind the "cleared" divider (every
 * message created before `CodeSession.clearedAt`).
 */
const savedTurns = (db: SessionsDb, sessionId: string) =>
  db
    .selectFrom('agent_turns')
    .where('session_id', '=', sessionId)
    .where('status', '<>', 'running')
    .where((eb) => eb.or([eb('rewound_at', 'is', null), eb('cleared_at', 'is not', null)]));

/** Turns strictly older (`older`) or newer than a turn's key, in the collection's (`started_at`, `id`) order. */
function beyondKey(started: Date, id: string, older: boolean) {
  const compare = sql.raw(older ? '<' : '>');
  return sql<boolean>`(started_at ${compare} ${started} or (started_at = ${started} and id ${compare} ${id}))`;
}

const keyOf = (row: TurnRow): string => cursorOf([row.started_at, row.id]);

/**
 * One page of a session's messages (the newest without a cursor), bounded by `limit` messages and by `PAGE_CHARS`;
 * saved replies' long texts are previews. The reply running now ends the newest page, whole.
 */
export async function listMessagePage(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  query: PageQuery,
): Promise<CursorPage<Message>> {
  await sessionFor(services, principal, sessionId);
  if (query.limit < 1) throw validation('limit must be 1 or more.');
  if (query.before !== undefined && query.after !== undefined) throw validation('Send before or after, not both.');
  const owner = ownerOf(principal);
  const direction = query.before !== undefined ? 'before' : query.after !== undefined ? 'after' : 'newest';
  const cursor = query.before ?? query.after;
  const at = cursor === undefined ? null : cursorValues(cursor, KEYS);
  const turnLimit = Math.ceil(Math.min(query.limit, MAX_PAGE_LIMIT) / 2);
  const toNewer = direction === 'after';
  // From the cursor's side outwards, one row more than the page (whether more lie beyond).
  const rows: readonly TurnRow[] = await asOwner(services, owner, (db) => {
    let select = savedTurns(db, sessionId).select(['id', 'started_at']);
    if (at !== null) select = select.where(beyondKey(at[0] as Date, at[1] as string, !toNewer));
    return select
      .orderBy('started_at', toNewer ? 'asc' : 'desc')
      .orderBy('id', toNewer ? 'asc' : 'desc')
      .limit(turnLimit + 1)
      .execute();
  });
  const decorations = await decorationsOf(services, owner, sessionId);
  // Taken from the cursor's side until the page's JSON passes PAGE_CHARS (the first turn always). Each turn is read
  // when it is its place's turn, with the event loop let go between two: a page that ends after three long replies
  // reads four, not the twenty its limit allows, and nobody else's request waits for all of them.
  const kept: { readonly row: TurnRow; readonly turn: Turn; readonly cards: readonly PlacedCard[] }[] = [];
  let size = 0;
  for (const row of rows.slice(0, turnLimit)) {
    if (kept.length > 0) await yieldToEventLoop();
    const saved = await asOwner(services, owner, (db) =>
      savedTurns(db, sessionId).select('turn').where('id', '=', row.id).executeTakeFirst(),
    );
    // Rewound or deleted since its key was read: no longer of this history.
    if (saved === undefined) continue;
    const turn = turnOf(saved);
    const cards = await decorations.cardsOf(row.id);
    const grown = size + sizeOf(turnMessages(turn, 0, cards, decorations).map(clippedMessage));
    if (kept.length > 0 && grown > PAGE_CHARS) break;
    kept.push({ row, turn, cards });
    size = grown;
  }
  const more = rows.length > kept.length;
  const ascending = toNewer ? kept : [...kept].reverse();
  const oldest = ascending[0]?.row;
  const newest = ascending.at(-1)?.row;
  if (oldest === undefined || newest === undefined) {
    // An empty slice past a cursor: the gap stays where it was (../../core/db/paging.ts).
    const running = direction === 'before' ? [] : await runningOf(services, owner, sessionId);
    return {
      data: running,
      prevCursor: direction === 'after' ? (cursor ?? null) : null,
      nextCursor: direction === 'before' ? (cursor ?? null) : null,
    };
  }
  const olderExists = toNewer || more;
  const newerExists = toNewer ? more : direction === 'before';
  const offset = await countOlder(services, owner, sessionId, oldest);
  const listed = decorations.withCompactions(
    ascending.flatMap(({ turn, cards }, index) => [...turnMessages(turn, offset + index, cards, decorations)]),
  );
  // The person's answer to a question the page's last reply asked is the next turn's words (./question-parts.ts).
  const next = newerExists ? await nextTurnWords(services, owner, sessionId, newest) : [];
  // Claude Code's own summaries are dividers, never the person's messages (./claude-summaries.ts).
  const folded = foldClaudeSummaries([...listed, ...next]);
  const following = next.filter((message) => !isClaudeSummary(message.content));
  const saved = folded.slice(0, folded.length - following.length);
  const running = newerExists ? [] : await runningOf(services, owner, sessionId);
  const all = withCompleteQuestions([...saved, ...following, ...running]);
  // What the turns carry beyond themselves (./turn-extras.ts: the files attached to the person's words).
  const extras = await turnExtras(
    services,
    owner,
    sessionId,
    ascending.map(({ row }) => row.id),
  );
  return {
    data: [
      ...all.slice(0, saved.length).map((message) => extras(clippedMessage(message))),
      ...all.slice(saved.length + following.length),
    ],
    prevCursor: olderExists ? keyOf(oldest) : null,
    nextCursor: newerExists ? keyOf(newest) : null,
  };
}

/** The reply running now (and the words it answers), whole, placed after every saved turn. */
async function runningOf(services: AppServices, owner: SessionOwner, sessionId: string): Promise<readonly Message[]> {
  const counted = await asOwner(services, owner, (db) =>
    savedTurns(db, sessionId)
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .executeTakeFirst(),
  );
  return runningReplyMessages(services, owner, sessionId, counted?.n ?? 0);
}

/** How many saved turns come before `row` (its index in the session). */
async function countOlder(services: AppServices, owner: SessionOwner, sessionId: string, row: TurnRow) {
  const counted = await asOwner(services, owner, (db) =>
    savedTurns(db, sessionId)
      .where(beyondKey(row.started_at, row.id, true))
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .executeTakeFirst(),
  );
  return counted?.n ?? 0;
}

/** The person's words of the saved turn right after `row` (none: it is the newest), as its user message. */
async function nextTurnWords(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  row: TurnRow,
): Promise<readonly Message[]> {
  const next = await asOwner(services, owner, (db) =>
    savedTurns(db, sessionId)
      .where(beyondKey(row.started_at, row.id, false))
      .select(['id', 'started_at', sql`json_extract(turn, '$.input')`.as('input')])
      .orderBy('started_at', 'asc')
      .orderBy('id', 'asc')
      .limit(1)
      .executeTakeFirst(),
  );
  if (next === undefined) return [];
  return [
    {
      id: `${next.id}:in`,
      conversationId: sessionId,
      role: 'user',
      content: typeof next.input === 'string' ? withoutTurnContext(next.input) : '',
      status: 'complete',
      position: 0,
      createdAt: next.started_at.toISOString(),
    },
  ];
}

/**
 * One saved message of a session with every part whole (a page's previews are clipped): a reply by its turn's id or
 * its reply id, the person's words by `<turn id>:in`.
 */
export async function messageWhole(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  messageId: string,
): Promise<Message> {
  await sessionFor(services, principal, sessionId);
  const owner = ownerOf(principal);
  const runs = await turnRunsOf(services, owner, sessionId);
  const replies = firstRunsOf(runs);
  const wanted = messageId.endsWith(':in') ? messageId.slice(0, -':in'.length) : messageId;
  const turnId = replies.has(wanted)
    ? wanted
    : ([...replies.entries()].find(([, replyId]) => replyId === wanted)?.[0] ?? wanted);
  const decorations = await decorationsOf(services, owner, sessionId, runs);
  const row = await asOwner(services, owner, (db) =>
    savedTurns(db, sessionId).select(['id', 'started_at', 'turn']).where('id', '=', turnId).executeTakeFirst(),
  );
  if (row === undefined) throw notFound('The message');
  const index = await countOlder(services, owner, sessionId, row);
  const messages = decorations.withCompactions(
    turnMessages(turnOf(row), index, await decorations.cardsOf(turnId), decorations),
  );
  const following = await nextTurnWords(services, owner, sessionId, row);
  const [user] = messages;
  const reply = withCompleteQuestions(foldClaudeSummaries([...messages, ...following])).find(
    (message) => message.role === 'assistant',
  );
  const found = messageId.endsWith(':in') ? user : reply;
  if (found === undefined) throw notFound('The message');
  return (await turnExtras(services, owner, sessionId, [row.id]))(found);
}

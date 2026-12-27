/**
 * Stub data for the mock realtime connection (MockRealtime): the direct conversation it simulates in, what
 * the other person "sends", and the pacing. Nothing here is listed by default — the direct conversation
 * appears (with a `conversation.updated` event) the first time the simulation runs, so the default mock
 * data stays the assistant-only set the current UI expects. ALL realtime mock data lives here.
 */
import type { ApiError, Conversation, Message } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { MOCK_ME, MOCK_PEOPLE, asParticipant } from './people.mock.ts';

function firstPerson(): (typeof MOCK_PEOPLE)[number] {
  const person = MOCK_PEOPLE[0];
  if (!person) throw new Error('realtime.mock: people fixture missing');
  return person;
}

const sam = firstPerson();

/** The other person in the simulated direct conversation. */
export const MOCK_DIRECT_PERSON = sam;

/** A direct (two-person) conversation between the signed-in user and MOCK_DIRECT_PERSON. */
export const MOCK_DIRECT_CONVERSATION: Conversation = {
  id: 'conv-direct-sam',
  kind: 'direct',
  title: sam.displayName,
  preview: '',
  updatedAt: new Date(MOCK_EPOCH_MS).toISOString(),
  messageCount: 0,
  createdAt: new Date(MOCK_EPOCH_MS).toISOString(),
  participants: [MOCK_ME, asParticipant(sam)],
  unreadCount: 0,
  pinned: false,
  lastReadMessageId: null,
};

/** Lines the other person sends, in turn (one per simulation). */
export const MOCK_INCOMING_LINES: readonly string[] = [
  'Hey! Are you around for a quick question?',
  'I pushed the new draft, could you take a look when you have a minute?',
  'Thanks, that helps a lot.',
];

/** Template of an incoming message (id, position, text and time are bound when sent). */
export const MOCK_INCOMING_TEMPLATE: Omit<Message, 'id' | 'position' | 'content' | 'createdAt' | 'conversationId'> = {
  role: 'user',
  author: { kind: 'user', id: sam.id },
  status: 'complete',
};

/** Pacing of the simulation (before `latencyScale`): typing shows this long before the message arrives. */
export const MOCK_REALTIME_TIMING = { connectMs: 120, typingMs: 1_800 } as const;

export const realtimeMock = {
  /** What a failed connection reports in the request log (the status goes `reconnecting`, then `offline`). */
  error: apiError('unavailable', 'Realtime service unavailable.', 'mock-req-realtime', true),
} satisfies { readonly error: ApiError };

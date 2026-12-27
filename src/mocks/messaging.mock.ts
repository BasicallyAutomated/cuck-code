/**
 * Stub data for messenger mode (capability `messaging`): direct, group and channel conversations with authored
 * threads — unread messages, quotes, reactions, a thread with replies, voice messages, a bot in a group — plus
 * everyone's read markers, what the simulated people answer when the user posts, and the endpoint variants of the
 * messaging API (src/api/contract/messaging.ts). ALL messenger mock data lives here; the backend's messaging fragment
 * (src/api/worker/mock/messaging.ts) and its simulation (…/messenger-sim.ts) only serve and pace it.
 *
 * The people are the directory's (src/mocks/directory.mock.ts), under the same ids, names and presence; the bot is
 * the app's assistant. Times are minutes before MOCK_EPOCH_MS, so every export is reproducible. Text is data.
 */
import type {
  AppNotification,
  Attachment,
  Conversation,
  CursorPage,
  DeleteMessageResult,
  Id,
  Message,
  MessagePart,
  MessageReactions,
  Participant,
  ParticipantRole,
  Person,
  ReactionSummary,
  ReadMarker,
  ReadMarkers,
  ReadState,
} from '../api/contract/index.ts';
import { plainExcerpt } from './content.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';

import { apiError } from './errors.ts';
import { wholePage } from './paginate.ts';
import { MOCK_ASSISTANT, MOCK_ME, MOCK_PEOPLE } from './people.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE = 60_000;
const iso = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE).toISOString();

/** Ids for tests and dev tools. */
export const MESSENGER_IDS = {
  /** Direct: Alex Chen (away). Two unread, a quote, a reaction. */
  alex: 'dm-alex',
  /** Direct: Priya Natarajan (busy). A voice message, unread. */
  priya: 'dm-priya',
  /** Group: Sam, Alex, Jordan. Reactions, read by everyone. */
  designCrit: 'group-design-crit',
  /** Group with the assistant in it (a team chat with an AI bot). */
  launch: 'group-launch',
  /** Channel: many members, a thread with replies, a mention of the user. */
  general: 'channel-general',
  /** Channel: quiet, all read. */
  releases: 'channel-releases',
} as const;

/** The root of #general's thread (its replies are listed by `listThreadReplies`). */
export const MESSENGER_THREAD_ROOT: Id = `${MESSENGER_IDS.general}-m3`;

/**
 * The colleagues the messenger conversations hold besides the people of src/mocks/people.mock.ts: the same ids, names
 * and presence as the People tab's directory (src/mocks/directory.mock.ts), kept here so messenger mode does not
 * depend on that tab.
 */
export const MESSENGER_COLLEAGUES: readonly Person[] = [
  { id: 'person-priya', kind: 'user', displayName: 'Priya Natarajan', avatarUrl: null, presence: 'busy' },
  { id: 'person-mateo', kind: 'user', displayName: 'Mateo García', avatarUrl: null, presence: 'online' },
  { id: 'person-sofia', kind: 'user', displayName: 'Sofia Rossi', avatarUrl: null, presence: 'online' },
  { id: 'person-lena', kind: 'user', displayName: 'Lena Schmidt', avatarUrl: null, presence: 'busy' },
  { id: 'person-kwame', kind: 'user', displayName: 'Kwame Mensah', avatarUrl: null, presence: 'online' },
  { id: 'person-noah', kind: 'user', displayName: 'Noah Williams', avatarUrl: null, presence: 'online' },
  { id: 'person-aiko', kind: 'user', displayName: 'Aiko Tanaka', avatarUrl: null, presence: 'offline' },
];

/** Everyone a seeded messenger conversation holds, by id (besides the user). */
const PEOPLE: ReadonlyMap<Id, Person> = new Map(
  [...MOCK_PEOPLE, ...MESSENGER_COLLEAGUES, MOCK_ASSISTANT].map((person): [Id, Person] => [person.id, person]),
);

/** A person as a participant with `role` (the signed-in user is MOCK_ME, the owner of what they created). */
export function messengerParticipant(personId: Id, role: ParticipantRole = 'member'): Participant | undefined {
  if (personId === MOCK_ME.id) return { ...MOCK_ME, role };
  const person = PEOPLE.get(personId);
  if (!person) return undefined;
  const { id, kind, displayName, avatarUrl, presence } = person;
  return { id, kind, displayName, avatarUrl, presence, role };
}

const participant = (personId: Id, role: ParticipantRole = 'member'): Participant => {
  const found = messengerParticipant(personId, role);
  if (!found) throw new Error(`messaging.mock: no person ${personId}`);
  return found;
};

/** One authored message: who, when (minutes before the epoch), and what. */
interface Post {
  readonly by: Id;
  readonly at: number;
  readonly text?: string;
  /** A voice message (its text, if any, is a caption). */
  readonly voice?: { readonly seconds: number };
  /** Who reacted with what. */
  readonly reactions?: readonly { readonly emoji: string; readonly by: readonly Id[] }[];
  /** The position (in the same conversation) this one quotes. */
  readonly quotes?: number;
  /** Replies in this message's thread. */
  readonly thread?: readonly Post[];
  readonly edited?: boolean;
}

interface Fixture {
  readonly id: Id;
  readonly kind: 'direct' | 'group' | 'channel';
  readonly title: string;
  /** Everyone besides the user; the first one owns a channel the user did not create. */
  readonly members: readonly Id[];
  readonly posts: readonly Post[];
  /** The user has read up to this position. */
  readonly readUpTo: number;
  /** Other people's markers: how far each has received and read (positions). Absent: everything. */
  readonly markers?: Readonly<Record<Id, { readonly read: number; readonly delivered: number }>>;
  readonly pinned?: boolean;
}

const ME = MOCK_ME.id;
const SAM = 'person-sam';
const ALEX = 'person-alex';
const JORDAN = 'person-jordan';
const PRIYA = 'person-priya';
const MATEO = 'person-mateo';
const SOFIA = 'person-sofia';
const LENA = 'person-lena';
const KWAME = 'person-kwame';
const NOAH = 'person-noah';
const AIKO = 'person-aiko';
const BOT = MOCK_ASSISTANT.id;

const FIXTURES: readonly Fixture[] = [
  {
    id: MESSENGER_IDS.alex,
    kind: 'direct',
    title: 'Alex Chen',
    members: [ALEX],
    readUpTo: 6,
    markers: { [ALEX]: { read: 5, delivered: 6 } },
    posts: [
      { by: ALEX, at: 1_520, text: 'Did the staging deploy go through last night?' },
      { by: ME, at: 1_512, text: 'It did, around 11. Smoke tests are green.' },
      { by: ME, at: 1_511, text: 'The cache warm-up took longer than usual though, about **4 minutes**.' },
      {
        by: ALEX,
        at: 1_490,
        text: 'Huh. I’ll look at the warm-up script tomorrow.',
        reactions: [{ emoji: '👍', by: [ME] }],
      },
      { by: ALEX, at: 95, text: 'Found it: the image sizes were being computed twice.', quotes: 3 },
      { by: ME, at: 90, text: 'Nice catch! Ship it when you’re ready.' },
      { by: ALEX, at: 14, text: 'Merged. Warm-up is back to 50 seconds.' },
      { by: ALEX, at: 13, text: 'Want me to backport it to the release branch too?' },
    ],
  },
  {
    id: MESSENGER_IDS.priya,
    kind: 'direct',
    title: 'Priya Natarajan',
    members: [PRIYA],
    readUpTo: 2,
    markers: { [PRIYA]: { read: 2, delivered: 2 } },
    posts: [
      { by: PRIYA, at: 260, text: 'Quick one before planning: are we still on for Thursday?' },
      { by: ME, at: 245, text: 'Yes, Thursday at 10. I’ll bring the roadmap draft.' },
      { by: PRIYA, at: 32, voice: { seconds: 14 } },
    ],
  },
  {
    id: MESSENGER_IDS.designCrit,
    kind: 'group',
    title: 'Design crit',
    members: [SAM, ALEX, JORDAN],
    readUpTo: 7,
    markers: {
      [SAM]: { read: 7, delivered: 7 },
      [ALEX]: { read: 7, delivered: 7 },
      [JORDAN]: { read: 6, delivered: 7 },
    },
    posts: [
      { by: SAM, at: 400, text: 'New onboarding flow is up in the file: three screens instead of five.' },
      { by: JORDAN, at: 392, text: 'Love the shorter path. Did we keep the skip link on step one?' },
      { by: SAM, at: 390, text: 'Yes, top right, same as before.' },
      {
        by: ALEX,
        at: 370,
        text: 'The illustration on the last screen is lovely.',
        reactions: [
          { emoji: '😍', by: [SAM, JORDAN] },
          { emoji: '👍', by: [ME] },
        ],
      },
      { by: ME, at: 360, text: 'Agreed. One thing: the button copy says “Continue” on every step.' },
      { by: ME, at: 359, text: 'Could the last one say what happens, like “Start writing”?', quotes: 3 },
      {
        by: SAM,
        at: 350,
        text: 'Good call, changing it now.',
        reactions: [{ emoji: '🙏', by: [ME, ALEX] }],
        edited: true,
      },
    ],
  },
  {
    id: MESSENGER_IDS.launch,
    kind: 'group',
    title: 'Launch crew',
    members: [SAM, SOFIA, BOT],
    readUpTo: 4,
    posts: [
      { by: SOFIA, at: 210, text: 'Press kit is final. Who’s sending the embargo note?' },
      { by: SAM, at: 205, text: 'I can, once the date is locked.' },
      { by: ME, at: 200, text: '@{appName} what time zone should the embargo use for a global launch?' },
      {
        by: BOT,
        at: 199,
        text: 'Use **UTC** in the note and add local times for your largest markets underneath, so nobody has to convert. A common choice is 13:00 UTC: morning in the Americas, afternoon in Europe, evening in Asia.',
      },
      { by: SOFIA, at: 120, text: '13:00 UTC works for me.', reactions: [{ emoji: '✅', by: [SAM] }] },
    ],
  },
  {
    id: MESSENGER_IDS.general,
    kind: 'channel',
    title: 'general',
    members: [PRIYA, SAM, ALEX, JORDAN, MATEO, SOFIA, LENA, KWAME, NOAH, AIKO],
    readUpTo: 4,
    pinned: false,
    posts: [
      { by: LENA, at: 2_900, text: 'Welcome to #general! Introduce yourselves and say what you’re working on. 👋' },
      { by: MATEO, at: 2_880, text: 'Hi all, Mateo here: frontend, mostly the editor these days.' },
      {
        by: PRIYA,
        at: 150,
        text: 'Reminder: the all-hands moves to **Friday 15:00** this week. Agenda in the thread.',
        reactions: [
          { emoji: '👍', by: [SAM, ALEX, MATEO, KWAME] },
          { emoji: '🎉', by: [SOFIA] },
        ],
        thread: [
          { by: PRIYA, at: 149, text: '1. Q3 numbers  2. The launch  3. Open questions' },
          { by: KWAME, at: 140, text: 'Can we leave ten minutes for the infra migration?' },
          { by: PRIYA, at: 138, text: 'Added it after the launch.' },
        ],
      },
      { by: SOFIA, at: 60, text: 'The new office plants arrived. They have names now. 🌿' },
      {
        by: NOAH,
        at: 25,
        text: 'Support queue is clear for the first time this month!',
        reactions: [{ emoji: '🎉', by: [PRIYA, LENA] }],
      },
      { by: SAM, at: 9, text: '@robin could you look at the empty-state copy before Friday?' },
    ],
  },
  {
    id: MESSENGER_IDS.releases,
    kind: 'channel',
    title: 'releases',
    members: [KWAME, ALEX, MATEO],
    readUpTo: 2,
    posts: [
      { by: KWAME, at: 3_200, text: '**v2.4.0** is out: faster sync, the new share sheet, 31 fixes.' },
      { by: ALEX, at: 3_150, text: 'Rollout at 100%, no regressions so far.' },
    ],
  },
];

// ── voice messages ────────────────────────────────────────────────────────────────────────────────

/** Loudness samples of a spoken-sounding swell (0…1), about 40 of them. */
export function voiceWaveform(seed: number, samples = 40): number[] {
  return Array.from({ length: samples }, (_, index) => {
    const phrase = Math.abs(Math.sin((index + seed) * 0.37)) * (0.55 + 0.45 * Math.sin((index + seed * 3) * 0.11));
    return Math.round(Math.min(1, Math.max(0.08, 0.15 + 0.8 * phrase)) * 100) / 100;
  });
}

/** Where the mock pretends voice messages are stored (the audio endpoint answers a generated clip). */
const VOICE_URL = 'https://media.example.org/voice';

function voiceAttachment(id: Id, seconds: number, at: string, seed: number): Attachment {
  return {
    id,
    name: 'Voice message.wav',
    mimeType: 'audio/wav',
    sizeBytes: 8_000 * seconds + 44,
    url: `${VOICE_URL}/${id}.wav`,
    durationMs: seconds * 1000,
    waveform: voiceWaveform(seed),
    createdAt: at,
  };
}

/**
 * The bytes of a voice clip (a WAV: mono, 8 kHz, 8-bit) `seconds` long: a soft, voice-like hum whose loudness
 * follows phrases. What the mock's audio endpoint answers for every voice message.
 */
export function voiceClip(seconds: number): Uint8Array<ArrayBuffer> {
  const rate = 8000;
  const samples = Math.max(1, Math.round(rate * seconds));
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string): void => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, 'data');
  view.setUint32(40, samples, true);
  for (let index = 0; index < samples; index += 1) {
    const time = index / rate;
    const phrase = Math.max(0, Math.sin(time * Math.PI * 0.9)) * (0.6 + 0.4 * Math.sin(time * 7));
    const voice = Math.sin(time * 2 * Math.PI * 180) + 0.4 * Math.sin(time * 2 * Math.PI * 360);
    bytes[44 + index] = 128 + Math.round(20 * phrase * voice);
  }
  return bytes;
}

/** The type of `voiceClip`'s bytes. */
export const VOICE_CLIP_TYPE = 'audio/wav';

/** The length (seconds) the audio endpoint uses for an attachment it has no duration for. */
export const DEFAULT_VOICE_SECONDS = 4;

// ── conversations, threads, markers ───────────────────────────────────────────────────────────────

const messageIdOf = (conversationId: Id, position: number): Id => `${conversationId}-m${String(position)}`;
const replyIdOf = (rootId: Id, position: number): Id => `${rootId}-r${String(position)}`;

function summarize(reactions: Post['reactions']): ReactionSummary[] | undefined {
  if (reactions === undefined || reactions.length === 0) return undefined;
  return reactions
    .map((reaction) => ({ emoji: reaction.emoji, count: reaction.by.length, reactedByMe: reaction.by.includes(ME) }))
    .sort((a, b) => b.count - a.count);
}

function toMessage(conversationId: Id, post: Post, position: number, extra: Partial<Message>): Message {
  const id = extra.threadId === undefined ? messageIdOf(conversationId, position) : replyIdOf(extra.threadId, position);
  const createdAt = iso(post.at);
  const assistant = post.by === BOT;
  const voice =
    post.voice === undefined ? undefined : voiceAttachment(`att-voice-${id}`, post.voice.seconds, createdAt, position);
  const text = post.text ?? '';
  const parts: MessagePart[] | undefined =
    voice === undefined
      ? undefined
      : [...(text === '' ? [] : [{ type: 'text', text } as const]), { type: 'attachment', attachment: voice }];
  const reactions = summarize(post.reactions);
  return {
    id,
    conversationId,
    role: assistant ? 'assistant' : 'user',
    author: { kind: assistant ? 'assistant' : 'user', id: post.by },
    content: text,
    status: 'complete',
    position,
    createdAt,
    ...(position > 1 && extra.threadId === undefined ? { parentId: messageIdOf(conversationId, position - 1) } : {}),
    ...(parts === undefined ? {} : { parts }),
    ...(reactions === undefined ? {} : { reactions }),
    ...(post.quotes === undefined ? {} : { replyToId: messageIdOf(conversationId, post.quotes) }),
    ...(post.edited === true ? { editedAt: iso(post.at - 2) } : {}),
    ...extra,
  };
}

/** Who reacted with what on a seeded message (the backend keeps it to toggle the user's own reactions). */
export interface SeededReactions {
  readonly messageId: Id;
  readonly reactions: readonly { readonly emoji: string; readonly by: readonly Id[] }[];
}

export interface MessengerSeed {
  /** The conversation records (listed with the assistant ones). */
  readonly conversations: readonly Conversation[];
  /** Each conversation's timeline (positions 1…N, thread replies excluded). Plain records: the dataset is data. */
  readonly threads: Readonly<Record<Id, readonly Message[]>>;
  /** Thread replies by root message id, ascending. */
  readonly replies: Readonly<Record<Id, readonly Message[]>>;
  /** Other people's read markers per conversation. */
  readonly markers: Readonly<Record<Id, readonly ReadMarker[]>>;
  readonly reactions: readonly SeededReactions[];
}

function buildFixture(fixture: Fixture): {
  readonly record: Conversation;
  readonly thread: readonly Message[];
  readonly replies: readonly [Id, readonly Message[]][];
  readonly markers: readonly ReadMarker[];
  readonly reactions: readonly SeededReactions[];
} {
  const replies: [Id, Message[]][] = [];
  const reactions: SeededReactions[] = [];
  const thread = fixture.posts.map((post, index) => {
    const position = index + 1;
    const rootId = messageIdOf(fixture.id, position);
    const threadReplies = (post.thread ?? []).map((reply, at) =>
      toMessage(fixture.id, reply, at + 1, { threadId: rootId }),
    );
    if (threadReplies.length > 0) replies.push([rootId, threadReplies]);
    for (const [at, reply] of (post.thread ?? []).entries()) {
      if (reply.reactions) reactions.push({ messageId: replyIdOf(rootId, at + 1), reactions: reply.reactions });
    }
    if (post.reactions) reactions.push({ messageId: rootId, reactions: post.reactions });
    const last = threadReplies.at(-1);
    return toMessage(
      fixture.id,
      post,
      position,
      last === undefined ? {} : { thread: { replyCount: threadReplies.length, lastReplyAt: last.createdAt } },
    );
  });
  const first = thread[0];
  const last = thread.at(-1);
  if (!first || !last) throw new Error(`messaging.mock: ${fixture.id} has no messages`);
  const unreadCount = thread.filter(
    (message) => message.position > fixture.readUpTo && message.author?.id !== ME,
  ).length;
  const record: Conversation = {
    id: fixture.id,
    kind: fixture.kind,
    title: fixture.title,
    preview: plainExcerpt(last.content),
    updatedAt: last.createdAt,
    messageCount: thread.length,
    createdAt: first.createdAt,
    participants: [
      participant(ME, fixture.kind === 'channel' ? 'member' : 'owner'),
      ...fixture.members.map((id, index) =>
        participant(id, fixture.kind === 'channel' && index === 0 ? 'owner' : 'member'),
      ),
    ],
    unreadCount,
    pinned: fixture.pinned === true,
    lastReadMessageId: messageIdOf(fixture.id, fixture.readUpTo),
  };
  const markers = fixture.members
    .filter((id) => id !== BOT)
    .map((personId): ReadMarker => {
      const marker = fixture.markers?.[personId] ?? { read: thread.length, delivered: thread.length };
      return {
        personId,
        readMessageId: marker.read > 0 ? messageIdOf(fixture.id, marker.read) : null,
        deliveredMessageId: marker.delivered > 0 ? messageIdOf(fixture.id, marker.delivered) : null,
      };
    });
  return { record, thread, replies, markers, reactions };
}

/** Everything the messenger conversations hold at start-up. Pure. */
export function createMessengerSeed(): MessengerSeed {
  const built = FIXTURES.map(buildFixture);
  return {
    conversations: built.map((entry) => entry.record),
    threads: Object.fromEntries(built.map((entry) => [entry.record.id, entry.thread])),
    replies: Object.fromEntries(built.flatMap((entry) => entry.replies)),
    markers: Object.fromEntries(built.map((entry) => [entry.record.id, entry.markers])),
    reactions: built.flatMap((entry) => entry.reactions),
  };
}

// ── the simulation (what other people do after the user posts) ────────────────────────────────────

/**
 * Pacing after a post, before `latencyScale`: the message reaches the others (`delivered`), one of them reads it
 * (`read`), types, and answers. A notification follows an answer the user has not read by then.
 */
export const MESSENGER_TIMING = {
  deliveredMs: 300,
  readMs: 900,
  typingMs: 1_300,
  answerMs: 3_000,
  notifyMs: 1_500,
} as const;

/** What the simulated people answer, in turn (a direct conversation's partner, or the next member of a group). */
export const MESSENGER_ANSWERS: readonly string[] = [
  'Sounds good, I’ll take a look this afternoon.',
  'Ha, fair point. Let’s go with that.',
  'Thanks! That helps a lot. 🙏',
  '@robin can we talk it through tomorrow morning?',
  'On it.',
];

/** The handle the answers mention the user by (`@robin`): a mention notifies even in a group or channel. */
export const MOCK_ME_HANDLE = 'robin';

/** A server notification about a message (a direct message, or a mention of the user). */
export function messageNotification(
  id: Id,
  kind: 'message' | 'mention',
  author: Participant,
  conversation: Pick<Conversation, 'id' | 'kind' | 'title'>,
  message: Pick<Message, 'id' | 'content' | 'createdAt'>,
): AppNotification {
  const where = conversation.kind === 'channel' ? `#${conversation.title}` : conversation.title;
  return {
    id,
    kind,
    title: kind === 'mention' ? `${author.displayName} mentioned you in ${where}` : author.displayName,
    body: plainExcerpt(message.content) || 'Voice message',
    createdAt: message.createdAt,
    readAt: null,
    actorId: author.id,
    conversationId: conversation.id,
    messageId: message.id,
  };
}

// ── endpoint variants ─────────────────────────────────────────────────────────────────────────────

/** What the mock refuses on its own. */
export const messagingErrors = {
  /** Every request while the simulated connection is down (`window.__app.simulateConnection(false)`). */
  offline: apiError('network', 'The device is offline.', 'mock-req-offline', true),
  /** Editing or deleting someone else's message. */
  notYours: apiError('forbidden', 'Only the author can change this message.', 'mock-req-forbidden-message', false),
  /** Posting to an assistant conversation (those stream: sendMessage). */
  notMessenger: apiError(
    'validation',
    'Post to direct, group or channel conversations.',
    'mock-req-validation-post',
    false,
  ),
};

export function createMessagingMocks() {
  const seed = createMessengerSeed();
  const general = seed.conversations.find((conversation) => conversation.id === MESSENGER_IDS.general);
  const generalThread = seed.threads[MESSENGER_IDS.general] ?? [];
  const sample = generalThread.at(-1);
  if (!general || !sample) throw new Error('messaging.mock: #general is missing');
  const replies = seed.replies[MESSENGER_THREAD_ROOT] ?? [];
  const markers: ReadMarkers = {
    conversationId: MESSENGER_IDS.designCrit,
    markers: seed.markers[MESSENGER_IDS.designCrit] ?? [],
  };
  const readState: ReadState = { conversationId: general.id, lastReadMessageId: sample.id, unreadCount: 0 };
  const reactions: MessageReactions = {
    messageId: sample.id,
    reactions: [{ emoji: '👍', count: 1, reactedByMe: true }],
  };
  const deleted: DeleteMessageResult = { conversationId: general.id, messageId: sample.id, deletedAt: iso(0) };
  return {
    seed,
    endpoints: {
      listParticipants: {
        populated: wholePage(general.participants),
        empty: wholePage<Participant>([]),
        error: apiError('unavailable', 'Members are temporarily unavailable.', 'mock-req-list-participants', true),
        loading: { delayMs: 1_600 },
      } satisfies MockVariants<CursorPage<Participant>>,
      postMessage: {
        /** A template: the backend answers the stored message. */
        success: sample,
        error: apiError('forbidden', 'You can’t post in this conversation.', 'mock-req-post-message', false),
      } satisfies MockMutationVariants<Message>,
      updateMessage: {
        success: { ...sample, editedAt: iso(0) },
        error: apiError('server', 'The message could not be changed.', 'mock-req-update-message', true),
      } satisfies MockMutationVariants<Message>,
      deleteMessage: {
        success: deleted,
        error: apiError('server', 'The message could not be deleted.', 'mock-req-delete-message', true),
      } satisfies MockMutationVariants<DeleteMessageResult>,
      setReaction: {
        success: reactions,
        error: apiError('server', 'The reaction could not be saved.', 'mock-req-set-reaction', true),
      } satisfies MockMutationVariants<MessageReactions>,
      listThreadReplies: {
        populated: wholePage(replies),
        empty: wholePage<Message>([]),
        error: apiError('unavailable', 'The thread is temporarily unavailable.', 'mock-req-list-thread', true),
        loading: { delayMs: 1_600 },
      } satisfies MockVariants<CursorPage<Message>>,
      markConversationRead: {
        success: readState,
        error: apiError('server', 'The read marker could not be saved.', 'mock-req-mark-read', true),
      } satisfies MockMutationVariants<ReadState>,
      listReadMarkers: {
        populated: markers,
        empty: { conversationId: markers.conversationId, markers: [] },
        error: apiError('unavailable', 'Receipts are temporarily unavailable.', 'mock-req-read-markers', true),
        loading: { delayMs: 1_600 },
      } satisfies MockVariants<ReadMarkers>,
      fetchAudio: {
        populated: { seconds: DEFAULT_VOICE_SECONDS },
        empty: { seconds: 1 },
        error: apiError('not_found', 'The recording could not be found.', 'mock-req-fetch-audio', false),
        loading: { delayMs: 1_600 },
      } satisfies MockVariants<{ readonly seconds: number }>,
      listContacts: {
        populated: wholePage([...MOCK_PEOPLE, ...MESSENGER_COLLEAGUES].toReversed()),
        empty: wholePage<Person>([]),
        error: apiError('unavailable', 'Contacts are temporarily unavailable.', 'mock-req-list-contacts', true),
        loading: { delayMs: 1_600 },
      } satisfies MockVariants<CursorPage<Person>>,
      // @gen:mock-variants
    },
    errors: messagingErrors,
  };
}

export type MessagingMocks = ReturnType<typeof createMessagingMocks>;

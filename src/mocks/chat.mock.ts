/**
 * Stub data for the /chat route — the first draft of the conversation/message contract. ALL chat mock
 * data and generators live here; the API worker (MockBackend) only serves, paces and mutates it.
 *
 *  - Conversations: a few named fixtures (one with exactly 10,000 messages, small ones, one stopped and
 *    one failed reply, one empty) plus seeded filler from `generateConversations`.
 *  - Messages: `generateMessage(seed, conversationId, position, count)` is pure per index, so a thread is
 *    served page by page without materializing it; `generateThread` is the same thing as an array.
 *  - Streams: authored replies chunked into token-sized deltas, with every failure/timing variant.
 *
 * Timestamps are fixed relative to MOCK_EPOCH_MS (not the clock), so every export is reproducible.
 * Text may contain `{appName}` (the backend resolves it from the brand; user text is never resolved).
 */
import { CAPABILITIES } from '../../config/capabilities.ts';
import type { MessageCalls, StopMessageResult } from '../api/contract/index.ts';
import { NO_MESSAGE_CALLS, SAMPLE_MESSAGE_CALLS } from './message-calls.mock.ts';
import type {
  ApiError,
  Conversation,
  ConversationSummary,
  CursorPage,
  DeleteConversationResult,
  Id,
  ListModelsResult,
  MediaProxyType,
  Message,
  MessageAuthor,
  MessageFeedback,
  MessagePart,
  MessageStatus,
  ModelInfo,
  SelectMessageVersionResult,
  SetMessageFeedbackResult,
  StreamEvent,
} from '../api/contract/index.ts';
import {
  assistantMarkdown,
  pickAssistantShape,
  plainExcerpt,
  title as randomTitle,
  tokenize,
  userMarkdown,
  type AssistantShape,
} from './content.ts';
import { apiError } from './errors.ts';
import { ASSISTANT_PARTICIPANTS, MOCK_ASSISTANT, MOCK_ME } from './people.mock.ts';
import { compareByUpdated, wholePage } from './paginate.ts';
import { Rng } from './random.ts';
import type { MockMutationVariants, MockStreamVariants, MockVariants } from './types.ts';

/** "Now" in the mock universe. */
export const MOCK_EPOCH_MS = Date.UTC(2026, 8, 30, 15, 0, 0);

const MINUTE = 60_000;
const iso = (ms: number): string => new Date(ms).toISOString();

// ── conversations ─────────────────────────────────────────────────────────────────────────────────

interface ConversationFixture {
  readonly id: Id;
  readonly title: string;
  readonly messageCount: number;
  /** Assistant replies cycle through these shapes instead of random ones. */
  readonly shapes?: readonly AssistantShape[];
  /** Status of the final (assistant) message. */
  readonly lastStatus?: Exclude<MessageStatus, 'complete' | 'streaming'>;
  /** Pinned to the top of the conversation list. */
  readonly pinned?: boolean;
}

/** Named conversations, most recently updated first. */
const FIXTURES = [
  { id: 'conv-huge', title: 'Long-running thread (10,000 messages)', messageCount: 10_000 },
  { id: 'conv-welcome', title: 'Getting started with {appName}', messageCount: 4, shapes: ['explain', 'code'] },
  {
    id: 'conv-formatting',
    title: 'Markdown formatting tour',
    messageCount: 12,
    shapes: ['mixed', 'table', 'footnotes', 'code', 'multilingual', 'explain'],
  },
  { id: 'conv-long-answer', title: 'A very long answer', messageCount: 4, shapes: ['short', 'long'] },
  { id: 'conv-stopped', title: 'Stopped reply', messageCount: 6, lastStatus: 'stopped' },
  { id: 'conv-failed', title: 'Interrupted reply', messageCount: 8, lastStatus: 'error' },
  { id: 'conv-empty', title: 'New conversation', messageCount: 0 },
  // Authored threads (AUTHORED_THREADS below): the chat's power features with realistic content.
  { id: 'conv-research', title: 'How far do swallows migrate?', messageCount: 4, pinned: true },
  { id: 'conv-versions', title: 'A name for the spring release', messageCount: 2 },
  { id: 'conv-attachments', title: 'Feedback on the onboarding screens', messageCount: 2 },
  { id: 'conv-math', title: 'Compound interest, step by step', messageCount: 2 },
] as const satisfies readonly ConversationFixture[];

/** Ids for tests and dev tools (`/chat/conv-huge` is the 10k-message thread). */
export const MOCK_CONVERSATION_IDS = {
  huge: FIXTURES[0].id,
  welcome: FIXTURES[1].id,
  formatting: FIXTURES[2].id,
  longAnswer: FIXTURES[3].id,
  stopped: FIXTURES[4].id,
  failed: FIXTURES[5].id,
  empty: FIXTURES[6].id,
  /** Replies with reasoning, tool calls and citations; pinned. */
  research: FIXTURES[7].id,
  /** The reply has three versions (regenerated twice). */
  versions: FIXTURES[8].id,
  /** The user's message carries two images and a PDF. */
  attachments: FIXTURES[9].id,
  /** TeX math and a Mermaid fence. */
  math: FIXTURES[10].id,
} as const;

/**
 * The one fixture the import has NOT brought into a session (the Chat tab says it "hasn't moved yet"): the fallback
 * screen stays covered. Every other assistant conversation is served as an imported chat, as
 * `node server/scripts/chat-import.ts --apply` leaves it: `session {id, imported: true}`, the turns in the session.
 */
export const MOCK_NOT_MOVED_CONVERSATION_ID: Id = 'conv-long-answer';

/** The session an imported conversation became (`ConversationSummary.session.id`). */
export const importedSessionId = (conversationId: Id): Id => `s-${conversationId}`;

/** A conversation as the import leaves it; with the Code tab off nothing moved (no sessions to move to). */
function imported(conversation: Conversation): Conversation {
  if (!CAPABILITIES.code.enabled || conversation.id === MOCK_NOT_MOVED_CONVERSATION_ID) return conversation;
  return { ...conversation, session: { id: importedSessionId(conversation.id), imported: true } };
}

/** Filler conversations generated per seed: with the 11 fixtures, 60 in all (two pages of the list, 30 each). */
export const GENERATED_CONVERSATION_COUNT = 49;

const FIXTURE_BY_ID: ReadonlyMap<Id, ConversationFixture> = new Map(
  FIXTURES.map((fixture): [Id, ConversationFixture] => [fixture.id, fixture]),
);

/** How long before the epoch a conversation's last message was sent. */
function recencyMs(seed: number, conversationId: Id): number {
  const fixtureIndex = FIXTURES.findIndex((fixture) => fixture.id === conversationId);
  if (fixtureIndex >= 0) return (fixtureIndex * 47 + 3) * MINUTE;
  return 2 * 60 * MINUTE + Rng.for(seed, conversationId, 'recency').int(0, 60 * 24 * 60) * MINUTE;
}

/** Per-conversation spacing between messages (40 s – 4 min). */
function stepMs(seed: number, conversationId: Id): number {
  return Rng.for(seed, conversationId, 'step').int(40, 240) * 1000;
}

/** Strictly increasing in `position` (jitter < step / 2), ending near the conversation's recency. */
function createdAtMs(seed: number, conversationId: Id, position: number, count: number): number {
  const step = stepMs(seed, conversationId);
  const end = MOCK_EPOCH_MS - recencyMs(seed, conversationId);
  const jitter = Math.floor(Rng.for(seed, conversationId, position, 'jitter').next() * (step / 2));
  return end - (count - position) * step - jitter;
}

export function messageId(conversationId: Id, position: number): Id {
  return `${conversationId}-m${String(position)}`;
}

/** Inverse of `messageId` for generated messages (lets the backend find one without scanning a thread). */
export function positionOfMessageId(conversationId: Id, id: Id): number | undefined {
  const prefix = `${conversationId}-m`;
  if (!id.startsWith(prefix)) return undefined;
  const position = Number(id.slice(prefix.length));
  return Number.isSafeInteger(position) && position > 0 ? position : undefined;
}

const DERIVED_TITLE_MAX_LENGTH = 48;

/**
 * Title the server derives from a user message of an untitled conversation, or undefined when the
 * message has no plain text to name it by (only a code block, a rule, …). The conversation then keeps
 * its placeholder title until a message that does: a title is never empty.
 */
export function titleFromMessage(content: string): string | undefined {
  const title = plainExcerpt(content, DERIVED_TITLE_MAX_LENGTH);
  return title.length > 0 ? title : undefined;
}

/** Cuts a reply at a token boundary around `fraction` of its length (stopped / failed replies). */
function truncate(content: string, fraction: number): string {
  const tokens = tokenize(content);
  return tokens.slice(0, Math.max(1, Math.floor(tokens.length * fraction))).join('');
}

const INTERRUPTED_ERROR = apiError(
  'stream_interrupted',
  'Upstream generation stopped before completion.',
  'mock-req-history-interrupted',
  true,
).error;

// ── models ────────────────────────────────────────────────────────────────────────────────────────

/** The models the picker offers (`GET /v1/models`), named after birds; one is listed but not available. */
export const MOCK_MODELS: readonly ModelInfo[] = [
  {
    id: 'swift-1',
    name: 'Swift',
    description: 'Quick answers for everyday questions.',
    tags: ['fast'],
    available: true,
    contextWindow: 128_000,
  },
  {
    id: 'kestrel-2',
    name: 'Kestrel',
    description: 'Thinks before it answers, searches the web and cites its sources.',
    tags: ['reasoning', 'vision'],
    available: true,
    contextWindow: 200_000,
  },
  {
    id: 'albatross-preview',
    name: 'Albatross',
    description: 'Long documents and deep research.',
    tags: ['reasoning', 'beta'],
    available: false,
    contextWindow: 1_000_000,
  },
];

/** Used when a request names no model. */
export const DEFAULT_MODEL_ID: Id = 'swift-1';

/** Replies from these models stream their reasoning, a tool call and citations (the reasoning script). */
export const REASONING_MODEL_IDS: ReadonlySet<Id> = new Set(['kestrel-2', 'albatross-preview']);

// ── authored threads ──────────────────────────────────────────────────────────────────────────────

/** One message of an authored thread; ids, times, parents and authors are filled in like generated ones. */
interface AuthoredMessage {
  readonly content: string;
  /** Structured parts besides the text (the text part is added from `content`, last). */
  readonly parts?: readonly MessagePart[];
  readonly model?: Id;
  readonly feedback?: MessageFeedback;
  /** Earlier versions of this message, oldest first (the authored one is the newest and active). */
  readonly earlier?: readonly Omit<AuthoredMessage, 'earlier'>[];
}

const MEDIA = 'https://media.example.org/uploads';

const RESEARCH_SEARCH_OUTPUT = JSON.stringify({
  results: [
    {
      title: 'Barn swallow migration: routes and timing',
      url: 'https://birds.example.org/species/barn-swallow/migration',
    },
    { title: 'Tracking swallows across the Sahara', url: 'https://research.example.net/papers/swallow-geolocators' },
    { title: 'Swallow (Hirundo rustica) — overview', url: 'https://encyclopedia.example.com/wiki/Barn_swallow' },
  ],
});

/**
 * Hand-written threads for the power features: reasoning, tool calls and citations; a reply with three versions;
 * attachments; math and a diagram. Odd positions are the user's, even ones the assistant's, as in generated threads.
 */
const AUTHORED_THREADS: ReadonlyMap<Id, readonly AuthoredMessage[]> = new Map<Id, readonly AuthoredMessage[]>([
  [
    'conv-research',
    [
      { content: 'How far do barn swallows migrate each year, and which route do the European ones take?' },
      {
        model: 'kestrel-2',
        feedback: { value: 'up', reason: null },
        parts: [
          {
            type: 'thinking',
            text: 'They want two things: the distance, and the route for the European population. Distances vary by breeding area, so I should give a range and a typical figure.\n\nFor the route, the interesting part is whether they cross the Sahara on a broad front or follow the coasts. I will search for a current source rather than rely on memory, then cite it.',
            durationMs: 6_400,
          },
          {
            type: 'tool_call',
            id: 'call-research-1',
            name: 'web_search',
            input: JSON.stringify({ query: 'barn swallow migration distance Europe Africa route', limit: 3 }),
          },
          { type: 'tool_result', toolCallId: 'call-research-1', output: RESEARCH_SEARCH_OUTPUT, isError: false },
          {
            type: 'citation',
            id: 'cite-research-1',
            title: 'Barn swallow migration: routes and timing',
            url: 'https://birds.example.org/species/barn-swallow/migration',
            snippet: 'European breeders winter south of the Sahara, mostly in southern Africa, about 10,000 km away.',
          },
          {
            type: 'citation',
            id: 'cite-research-2',
            title: 'Tracking swallows across the Sahara',
            url: 'https://research.example.net/papers/swallow-geolocators',
            snippet: 'Geolocator data show a broad-front crossing of the Mediterranean and the desert.',
          },
          {
            type: 'citation',
            id: 'cite-research-3',
            title: 'Swallow (Hirundo rustica) — overview',
            url: 'https://encyclopedia.example.com/wiki/Barn_swallow',
          },
        ],
        content: `Barn swallows that breed in Europe travel roughly **10,000 km** each way to winter in southern Africa [1].

- **Route:** most cross the Mediterranean and the Sahara on a broad front instead of funnelling through a few straits [2].
- **Pace:** they feed on the wing as they go, covering about 200–300 km a day, a little faster in spring [1].
- **Timing:** they leave in September and October and are back between March and May [3].

Birds from Britain tend to winter furthest south, around the Cape, while those from eastern Europe spread across eastern Africa [1].`,
      },
      { content: 'Can you put that in a table by breeding region?' },
      {
        model: 'kestrel-2',
        parts: [
          {
            type: 'tool_call',
            id: 'call-research-2',
            name: 'lookup_dataset',
            input: JSON.stringify({ dataset: 'ringing-recoveries', species: 'Hirundo rustica' }),
          },
          {
            type: 'tool_result',
            toolCallId: 'call-research-2',
            output: JSON.stringify({ error: 'dataset_unavailable', detail: 'The ringing archive is offline.' }),
            isError: true,
          },
          {
            type: 'citation',
            id: 'cite-research-4',
            title: 'Barn swallow migration: routes and timing',
            url: 'https://birds.example.org/species/barn-swallow/migration',
          },
        ],
        content: `The ringing archive was offline, so this table comes from the source above [1]:

| Breeding region | Wintering area | One-way distance |
| :--- | :--- | ---: |
| Britain and Ireland | South Africa | ~10,000 km |
| Western Europe | Central and southern Africa | 8,000–10,000 km |
| Eastern Europe | East Africa | 7,000–9,000 km |`,
      },
    ],
  ],
  [
    'conv-versions',
    [
      { content: 'Suggest a name for our spring release. One calm word, easy to say.' },
      {
        model: 'swift-1',
        earlier: [
          {
            model: 'swift-1',
            content: `**Drift** — it suggests ease and steady motion, and it is short enough for a banner.`,
          },
          {
            model: 'kestrel-2',
            content: `**Glide**. It sounds calm, works as a verb ("glide through setup") and fits a release about smoother onboarding.`,
          },
        ],
        content: `How about **Thermal**?

- It is the rising air a swallow rides without flapping: lift for free.
- It hints at warmth, which suits spring.
- It is one word, two syllables, and hard to mishear.`,
      },
    ],
  ],
  [
    'conv-attachments',
    [
      {
        content: 'Here are the first two onboarding screens and the spec. Does the flow read clearly?',
        parts: [
          {
            type: 'attachment',
            attachment: {
              id: 'att-onboarding-1',
              name: 'onboarding-step-1.png',
              mimeType: 'image/png',
              sizeBytes: 482_113,
              url: `${MEDIA}/onboarding-step-1.png`,
              width: 1280,
              height: 800,
              createdAt: iso(MOCK_EPOCH_MS - 9 * 60 * MINUTE),
            },
          },
          {
            type: 'attachment',
            attachment: {
              id: 'att-onboarding-2',
              name: 'onboarding-step-2.png',
              mimeType: 'image/png',
              sizeBytes: 517_904,
              url: `${MEDIA}/onboarding-step-2.png`,
              width: 1280,
              height: 800,
              createdAt: iso(MOCK_EPOCH_MS - 9 * 60 * MINUTE),
            },
          },
          {
            type: 'attachment',
            attachment: {
              id: 'att-onboarding-spec',
              name: 'onboarding-spec.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 1_284_502,
              url: `${MEDIA}/onboarding-spec.pdf`,
              createdAt: iso(MOCK_EPOCH_MS - 9 * 60 * MINUTE),
            },
          },
        ],
      },
      {
        content: `Mostly, yes. A few things would make it read faster:

1. **Step 1** asks for a name and a photo at once. Ask for the name first; the photo can wait until later.
2. **Step 2** has two primary buttons. Keep "Continue" as the only primary action and make "Skip" a quiet link.
3. The spec says the progress bar has four steps, but the screens show three. Pick one and match both.`,
      },
    ],
  ],
  [
    'conv-math',
    [
      { content: 'How does compound interest work? Show me the formula and how the money flows.' },
      {
        content: `Interest is added to the balance, and the next period's interest is paid on that larger balance. With a principal $P$, a yearly rate $r$, $n$ compounding periods a year and $t$ years:

$$
A = P\\left(1 + \\frac{r}{n}\\right)^{nt}
$$

For example, $P = 1000$ at $r = 5\\%$ compounded monthly ($n = 12$) for $t = 10$ years gives $A \\approx 1647.01$.

Compounded continuously, the limit is $A = Pe^{rt}$.

\`\`\`mermaid
flowchart LR
  P[Principal] --> I[Interest for the period]
  I --> B[New balance]
  B -->|next period| I
\`\`\``,
      },
    ],
  ],
]);

/** Id of an earlier version of an authored message. */
const versionId = (id: Id, index: number): Id => `${id}-v${String(index)}`;

/** What an authored message says, by its position (odd: the user's). */
function authoredBody(authored: Omit<AuthoredMessage, 'earlier'>, position: number) {
  const user = position % 2 === 1;
  const parts = authored.parts ? { parts: [...authored.parts, { type: 'text', text: authored.content } as const] } : {};
  return {
    role: user ? 'user' : 'assistant',
    author: user ? USER_AUTHOR : ASSISTANT_AUTHOR,
    content: authored.content,
    status: 'complete',
    ...parts,
    ...(authored.model === undefined ? {} : { model: authored.model }),
    ...(authored.feedback === undefined ? {} : { feedback: authored.feedback }),
  } as const;
}

/** The active message of an authored thread at `position`, or undefined when the thread is not authored. */
function authoredMessage(
  conversationId: Id,
  position: number,
  base: Pick<Message, 'id' | 'conversationId' | 'position' | 'createdAt' | 'parentId'>,
): Message | undefined {
  const authored = AUTHORED_THREADS.get(conversationId)?.[position - 1];
  if (!authored) return undefined;
  const earlier = authored.earlier ?? [];
  const versions =
    earlier.length > 0
      ? { versions: { ids: [...earlier.map((_, index) => versionId(base.id, index)), base.id], index: earlier.length } }
      : {};
  return { ...authoredBody(authored, position), ...base, ...versions };
}

/**
 * The earlier versions of a seeded message (oldest first), each carrying its place in `versions`; empty when it
 * has none. The backend seeds its branch table with them, so selecting one swaps it in.
 */
export function earlierVersions(seed: number, conversationId: Id, position: number, count: number): Message[] {
  const earlier = AUTHORED_THREADS.get(conversationId)?.[position - 1]?.earlier ?? [];
  if (earlier.length === 0) return [];
  const active = generateMessage(seed, conversationId, position, count);
  const ids = [...earlier.map((_, index) => versionId(active.id, index)), active.id];
  return earlier.map((version, index) => ({
    ...authoredBody(version, position),
    id: versionId(active.id, index),
    conversationId,
    position,
    createdAt: active.createdAt,
    ...(active.parentId === undefined ? {} : { parentId: active.parentId }),
    versions: { ids, index },
  }));
}

/** Positions with earlier versions, per authored conversation (the backend seeds its branch table with them). */
export const VERSIONED_POSITIONS: ReadonlyMap<Id, readonly number[]> = new Map(
  [...AUTHORED_THREADS].flatMap(([id, thread]): [Id, number[]][] => {
    const positions = thread.flatMap((message, index) => ((message.earlier ?? []).length > 0 ? [index + 1] : []));
    return positions.length > 0 ? [[id, positions]] : [];
  }),
);

/** Authors of assistant-conversation messages (the signed-in user and the assistant). */
export const USER_AUTHOR = { kind: 'user', id: MOCK_ME.id } as const satisfies MessageAuthor;
export const ASSISTANT_AUTHOR = { kind: 'assistant', id: MOCK_ASSISTANT.id } as const satisfies MessageAuthor;

/** Messenger fields of an assistant conversation: the user and the assistant, all read, not pinned. */
function assistantConversation(lastMessageId: Id | null) {
  return {
    kind: 'assistant',
    participants: ASSISTANT_PARTICIPANTS,
    unreadCount: 0,
    pinned: false,
    lastReadMessageId: lastMessageId,
  } as const;
}

/**
 * One message of a conversation, as a pure function of (seed, conversation, position): odd positions
 * are the user's, even ones the assistant's. `count` anchors timestamps and the final message's status.
 */
export function generateMessage(seed: number, conversationId: Id, position: number, count: number): Message {
  const rng = Rng.for(seed, conversationId, position);
  const fixture = FIXTURE_BY_ID.get(conversationId);
  const role = position % 2 === 1 ? 'user' : 'assistant';
  const createdAt = iso(createdAtMs(seed, conversationId, position, count));
  const base = {
    id: messageId(conversationId, position),
    conversationId,
    position,
    createdAt,
    ...(position > 1 ? { parentId: messageId(conversationId, position - 1) } : {}),
  } as const;
  const authored = authoredMessage(conversationId, position, base);
  if (authored) return authored;
  if (role === 'user') {
    return { ...base, role, author: USER_AUTHOR, content: userMarkdown(rng), status: 'complete' };
  }
  const shapes = fixture?.shapes;
  const shape = shapes ? (shapes[(position / 2 - 1) % shapes.length] ?? 'short') : pickAssistantShape(rng);
  const content = assistantMarkdown(rng, shape);
  const lastStatus = position === count ? fixture?.lastStatus : undefined;
  const author = ASSISTANT_AUTHOR;
  if (lastStatus === 'stopped') {
    return { ...base, role, author, content: truncate(content, 0.55), status: 'stopped' };
  }
  if (lastStatus === 'error') {
    return { ...base, role, author, content: truncate(content, 0.4), status: 'error', error: INTERRUPTED_ERROR };
  }
  return { ...base, role, author, content, status: 'complete' };
}

/** Positions 1…count of one conversation (the 10,000-message thread included). */
export function generateThread(seed: number, count: number, conversationId: Id): Message[] {
  return Array.from({ length: count }, (_, index) => generateMessage(seed, conversationId, index + 1, count));
}

/** Conversation record consistent with its generated thread (counts, preview, timestamps). */
export function conversationRecord(
  seed: number,
  spec: { readonly id: Id; readonly title: string; readonly messageCount: number; readonly pinned?: boolean },
): Conversation {
  const { id, title, messageCount } = spec;
  const pinned = spec.pinned === true ? { pinned: true } : {};
  if (messageCount === 0) {
    const at = iso(MOCK_EPOCH_MS - recencyMs(seed, id));
    return {
      id,
      title,
      preview: '',
      updatedAt: at,
      messageCount,
      createdAt: at,
      ...assistantConversation(null),
      ...pinned,
    };
  }
  const first = generateMessage(seed, id, 1, messageCount);
  const last = messageCount === 1 ? first : generateMessage(seed, id, messageCount, messageCount);
  return {
    id,
    title,
    preview: plainExcerpt(last.content),
    updatedAt: last.createdAt,
    messageCount,
    createdAt: first.createdAt,
    ...assistantConversation(last.id),
    ...pinned,
  };
}

/** Seeded filler conversations with varied lengths (some end on an unanswered user message). */
export function generateConversations(seed: number, n: number): Conversation[] {
  return Array.from({ length: n }, (_, index) => {
    const id = `conv-${String(index + 1).padStart(3, '0')}`;
    const rng = Rng.for(seed, id, 'conversation');
    const messageCount = rng.weighted<number>([
      [rng.int(1, 6), 3],
      [rng.int(8, 30), 4],
      [rng.int(40, 140), 1],
    ]);
    return conversationRecord(seed, { id, title: randomTitle(rng), messageCount });
  });
}

/** A conversation preloaded by dev tooling (`window.__app.preloadMessages`) under an unknown id. */
export function preloadedConversation(seed: number, id: Id, messageCount: number): Conversation {
  return conversationRecord(seed, { id, title: `Preloaded thread (${String(messageCount)} messages)`, messageCount });
}

export function toSummary(conversation: Conversation): ConversationSummary {
  const {
    createdAt: _createdAt,
    temporary: _temporary,
    assistantId: _assistantId,
    spaceId: _spaceId,
    usage: _usage,
    ...summary
  } = conversation;
  return summary;
}

// ── variants ──────────────────────────────────────────────────────────────────────────────────────

/** What a just-created conversation looks like (also the `getConversation` empty variant's template). */
const NEW_CONVERSATION: Conversation = {
  id: 'conv-template-new',
  title: 'New conversation',
  preview: '',
  updatedAt: iso(MOCK_EPOCH_MS),
  messageCount: 0,
  createdAt: iso(MOCK_EPOCH_MS),
  ...assistantConversation(null),
};

export const createConversationMutation = {
  success: NEW_CONVERSATION,
  error: apiError('rate_limited', 'Too many new conversations; retry later.', 'mock-req-create-conversation', true),
} satisfies MockMutationVariants<Conversation>;

/**
 * Every seed-dependent chat variant. The MockBackend serves exactly these (or pages of them). `others`: records of
 * other kinds listed with the assistant conversations (messenger mode's, src/mocks/messaging.mock.ts).
 */
export function createChatMocks(seed: number, others: readonly Conversation[] = []) {
  const conversations = [
    ...[
      ...FIXTURES.map((fixture) => conversationRecord(seed, fixture)),
      ...generateConversations(seed, GENERATED_CONVERSATION_COUNT),
    ].map(imported),
    ...others,
  ].sort(compareByUpdated);
  const welcome = MOCK_CONVERSATION_IDS.welcome;
  const welcomeCount = FIXTURE_BY_ID.get(welcome)?.messageCount ?? 0;
  const huge = conversations.find((conversation) => conversation.id === MOCK_CONVERSATION_IDS.huge);
  if (!huge) throw new Error('chat.mock: the 10k fixture is missing');

  return {
    /** Full records, ascending by (updatedAt, id): the backend's initial conversation table. */
    conversations: conversations as readonly Conversation[],
    /** Variants per chat endpoint (src/mocks/index.ts spreads them into the dataset). */
    endpoints: {
      listConversations: {
        populated: wholePage(conversations.map(toSummary)),
        empty: wholePage<ConversationSummary>([]),
        error: apiError('unavailable', 'Conversation service unavailable.', 'mock-req-list-conversations', true),
        loading: { delayMs: 1_600 },
      } satisfies MockVariants<CursorPage<ConversationSummary>>,
      getConversation: {
        populated: huge,
        /** Bound to the requested id when served: the conversation exists but has no messages yet. */
        empty: NEW_CONVERSATION,
        error: apiError('server', 'Failed to load the conversation.', 'mock-req-get-conversation', true),
        loading: { delayMs: 1_600 },
      } satisfies MockVariants<Conversation>,
      /** `populated` is one representative thread; every thread is served from `generateThread`. */
      listMessages: {
        populated: wholePage(generateThread(seed, welcomeCount, welcome)),
        empty: wholePage<Message>([]),
        error: apiError('server', 'Failed to load messages.', 'mock-req-list-messages', true),
        loading: { delayMs: 1_600 },
      } satisfies MockVariants<CursorPage<Message>>,
      listModels: {
        populated: { models: MOCK_MODELS, defaultModelId: DEFAULT_MODEL_ID },
        empty: { models: [], defaultModelId: DEFAULT_MODEL_ID },
        error: apiError('unavailable', 'The model catalog is unavailable.', 'mock-req-list-models', true),
        loading: { delayMs: 1_600 },
      } satisfies MockVariants<ListModelsResult>,
      updateConversation: {
        /** A template: the backend answers the updated record. */
        success: NEW_CONVERSATION,
        error: apiError('validation', 'The title must not be blank.', 'mock-req-update-conversation', false),
      } satisfies MockMutationVariants<Conversation>,
      deleteConversation: {
        /** Bound to the deleted conversation's id. */
        success: { id: NEW_CONVERSATION.id },
        error: apiError('server', 'The conversation could not be deleted.', 'mock-req-delete-conversation', true),
      } satisfies MockMutationVariants<DeleteConversationResult>,
      setMessageFeedback: {
        /** Bound to the rated message and the request's value and reason. */
        success: { messageId: STREAM_TEMPLATE.assistantMessageId, value: 'up', reason: null },
        error: apiError('server', 'The rating could not be saved.', 'mock-req-set-message-feedback', true),
      } satisfies MockMutationVariants<SetMessageFeedbackResult>,
      selectMessageVersion: {
        /** A template: the backend answers the new active path. */
        success: { messages: [], messageCount: 0 },
        error: apiError(
          'reply_running',
          'A response is streaming in this conversation.',
          'mock-req-select-message-version',
          true,
        ),
      } satisfies MockMutationVariants<SelectMessageVersionResult>,
      getMessageCalls: {
        populated: SAMPLE_MESSAGE_CALLS,
        empty: NO_MESSAGE_CALLS,
        error: apiError('server', 'The reply’s calls could not be loaded.', 'mock-req-get-message-calls', true),
        loading: { delayMs: 1_600 },
      } satisfies MockVariants<MessageCalls>,
      sendMessage: { stream: sendMessageStream, reasoningStream: sendReasoningStream, mutation: sendMessageMutation },
      regenerateMessage: {
        stream: regenerateMessageStream,
        reasoningStream: regenerateReasoningStream,
        mutation: regenerateMessageMutation,
      },
      editMessage: { stream: editMessageStream, reasoningStream: sendReasoningStream, mutation: editMessageMutation },
      cancelMessage: cancelMessageMutation,
      stopMessage: {
        /** A template: the backend answers the stopped message's id, and whether it was still running. */
        success: { messageId: STREAM_TEMPLATE.assistantMessageId, stopped: true },
        error: apiError('server', 'The reply could not be stopped.', 'mock-req-stop-message', true),
      } satisfies MockMutationVariants<StopMessageResult>,
      // @gen:mock-variants
    },
  };
}

export type ChatMocks = ReturnType<typeof createChatMocks>;

// ── streams ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Identity placeholders inside the stream scripts and mutation templates. The backend binds them to the
 * real conversation, ids, client ids, positions and timestamps of each request.
 */
export const STREAM_TEMPLATE = {
  conversationId: 'conv-template',
  userMessageId: 'msg-template-user',
  userClientMessageId: 'client-template-user',
  assistantMessageId: 'msg-template-assistant',
  assistantClientMessageId: 'client-template-assistant',
} as const;

const TEMPLATE_USER: Message = {
  id: STREAM_TEMPLATE.userMessageId,
  clientMessageId: STREAM_TEMPLATE.userClientMessageId,
  conversationId: STREAM_TEMPLATE.conversationId,
  role: 'user',
  author: USER_AUTHOR,
  // Bound to the request's content (the echo of what the user sent).
  content: '',
  status: 'complete',
  position: 1,
  createdAt: iso(MOCK_EPOCH_MS),
};

const TEMPLATE_ASSISTANT: Message = {
  id: STREAM_TEMPLATE.assistantMessageId,
  clientMessageId: STREAM_TEMPLATE.assistantClientMessageId,
  conversationId: STREAM_TEMPLATE.conversationId,
  role: 'assistant',
  author: ASSISTANT_AUTHOR,
  content: '',
  status: 'streaming',
  position: 2,
  createdAt: iso(MOCK_EPOCH_MS),
};

/** The authored replies (exported so tests can compare the streamed result with the source). */
export const STREAM_REPLY_TEXT = {
  send: `Here is a short walkthrough of how **{appName}** keeps long conversations fast. The idea is to do as little work as possible on the UI thread, and to do each piece of work only once.

The main steps:

1. Fetch only the last screenful of messages when a conversation opens.
2. Parse markdown in a worker, block by block, as the reply streams in.
3. Render only the rows near the viewport and keep everything else virtualized.

| Stage | Where it runs | Budget |
| :--- | :---: | ---: |
| Fetch and validate | API worker | 50 ms |
| Parse and highlight | Markdown worker | 8 ms per block |
| Convert to elements | Main thread | 4 ms per slice |

A page request asks for a bounded window and follows cursors in either direction:

\`\`\`typescript
const page = await api.listMessages(conversationId, { limit: 40, before: cursor });
timeline.prepend(page.data);
\`\`\`

And the whole check suite runs locally with one command:

\`\`\`bash
pnpm check:host
\`\`\`

For more background, read [the streaming guide](https://example.com/docs/streaming), which covers pacing and cancellation in depth.[^pacing]

[^pacing]: Deltas are coalesced to at most one render patch per frame, so a fast stream never floods the page.`,
  regenerate: `Let me try that again with a different angle. **{appName}** treats the reply you are reading as a stream of small, ordered pieces, and the layout stays stable while it grows.

What stays constant while a reply streams:

- Rows above the reply never re-render.
- Completed blocks are promoted once and keep their identity.
- Only the unfinished tail block changes between frames.

| Concern | Strategy |
| :--- | :--- |
| Scrolling | Follow the bottom only while pinned |
| Focus | Restored to the feed if a row unmounts |
| Errors | Partial text is kept, with a retry |

Here is the shape of a delta on the wire:

\`\`\`json
{ "type": "message.delta", "messageId": "m-2", "seq": 17, "delta": " world" }
\`\`\`

And a tiny consumer that appends them in order:

\`\`\`python
def apply(text: str, deltas: list[tuple[int, str]]) -> str:
    return text + "".join(delta for _, delta in sorted(deltas))
\`\`\`

The [event stream format](https://example.org/spec/server-sent-events) is plain text, one event per blank-line-separated block.[^sse]

[^sse]: Only \`data:\` lines carry JSON here; comments and retry hints are ignored by the client.`,
} as const;

function deltaEvents(text: string, from = 0, to = Number.POSITIVE_INFINITY): StreamEvent[] {
  return tokenize(text)
    .slice(from, to)
    .map((delta, index) => ({
      type: 'message.delta',
      messageId: STREAM_TEMPLATE.assistantMessageId,
      seq: from + index + 1,
      delta,
    }));
}

/** A reply's structured parts as a stream sends them: events before the text, events after it, the final list. */
export interface StreamedParts {
  readonly before: readonly StreamEvent[];
  readonly after: readonly StreamEvent[];
  /** The terminal message's `parts` (the streamed ones in order, then the text). */
  readonly final: (text: string) => readonly MessagePart[];
}

export function streamVariants(
  text: string,
  options: {
    readonly accepted: boolean;
    readonly errorBeforeStart: ApiError;
    readonly midStreamError: ApiError;
    readonly parts?: StreamedParts;
  },
): MockStreamVariants {
  const opening: StreamEvent[] = [
    ...(options.accepted ? [{ type: 'message.accepted', message: TEMPLATE_USER } as const] : []),
    { type: 'message.created', message: TEMPLATE_ASSISTANT },
  ];
  const tokenCount = tokenize(text).length;
  const cut = Math.floor(tokenCount * 0.45);
  const { parts } = options;
  const before = parts?.before ?? [];
  const finalParts = (content: string) => (parts ? { parts: parts.final(content) } : {});
  return {
    populated: [
      ...opening,
      ...before,
      ...deltaEvents(text),
      ...(parts?.after ?? []),
      {
        type: 'message.completed',
        message: { ...TEMPLATE_ASSISTANT, content: text, status: 'complete', ...finalParts(text) },
      },
    ],
    empty: [...opening, { type: 'message.completed', message: { ...TEMPLATE_ASSISTANT, status: 'complete' } }],
    errorBeforeStart: options.errorBeforeStart,
    errorMidStream: [
      ...opening,
      ...before,
      ...deltaEvents(text, 0, cut),
      { type: 'message.error', messageId: STREAM_TEMPLATE.assistantMessageId, error: options.midStreamError.error },
    ],
    loading: { firstTokenDelayMs: 8_000 },
  };
}

/** One `message.part` event of the template reply. */
export const partEvent = (index: number, part: MessagePart): StreamEvent => ({
  type: 'message.part',
  messageId: STREAM_TEMPLATE.assistantMessageId,
  index,
  part,
});

/** The reasoning script's reply: it thinks in three steps, searches the web, answers and cites two sources. */
export const REASONING_REPLY = {
  thinking: [
    'First, what is being asked: a short explanation, not a survey.',
    ' The answer should name the moving parts and say where each one runs.',
    '\n\nThe numbers change between releases, so I will check the current documentation and cite it.',
  ],
  thinkingMs: 3_800,
  toolCall: {
    type: 'tool_call',
    id: 'call-template-1',
    name: 'web_search',
    input: JSON.stringify({ query: '{appName} streaming architecture workers', limit: 2 }),
  },
  toolResult: {
    type: 'tool_result',
    toolCallId: 'call-template-1',
    output: JSON.stringify({
      results: [
        { title: 'How streaming replies stay smooth', url: 'https://docs.example.com/guides/streaming' },
        { title: 'Workers and the main thread', url: 'https://engineering.example.org/posts/workers' },
      ],
    }),
    isError: false,
  },
  citations: [
    {
      type: 'citation',
      id: 'cite-template-1',
      title: 'How streaming replies stay smooth',
      url: 'https://docs.example.com/guides/streaming',
      snippet: 'Tokens go from the network worker to the markdown worker; the page only receives finished blocks.',
    },
    {
      type: 'citation',
      id: 'cite-template-2',
      title: 'Workers and the main thread',
      url: 'https://engineering.example.org/posts/workers',
    },
  ],
  text: `Short version: the work happens off the page, and each piece happens once.

1. **Network:** a worker reads the reply as it streams and validates every event [1].
2. **Parsing:** a second worker turns the text into finished blocks, so a token only touches the block it belongs to [1].
3. **Drawing:** the page shows only the messages near the viewport, so a long thread costs no more than a short one [2].

That split is why scrolling stays smooth while a reply is still arriving [2].`,
} as const satisfies {
  readonly thinking: readonly string[];
  readonly thinkingMs: number;
  readonly toolCall: MessagePart;
  readonly toolResult: MessagePart;
  readonly citations: readonly MessagePart[];
  readonly text: string;
};

const REASONING_PARTS: StreamedParts = (() => {
  const thinkingSoFar = REASONING_REPLY.thinking.map((_, step) => REASONING_REPLY.thinking.slice(0, step + 1).join(''));
  const fullThinking = REASONING_REPLY.thinking.join('');
  const thinkingDone: MessagePart = { type: 'thinking', text: fullThinking, durationMs: REASONING_REPLY.thinkingMs };
  const [first, second] = REASONING_REPLY.citations;
  return {
    before: [
      ...thinkingSoFar.map((text) => partEvent(0, { type: 'thinking', text })),
      partEvent(0, thinkingDone),
      partEvent(1, REASONING_REPLY.toolCall),
      partEvent(2, REASONING_REPLY.toolResult),
      partEvent(3, first),
      partEvent(4, second),
    ],
    after: [],
    final: (text) => [
      thinkingDone,
      REASONING_REPLY.toolCall,
      REASONING_REPLY.toolResult,
      ...REASONING_REPLY.citations,
      { type: 'text', text },
    ],
  };
})();

export const STREAM_DROPPED = apiError(
  'stream_interrupted',
  'Upstream model connection dropped.',
  'mock-req-stream-interrupted',
  true,
);

export const sendMessageMutation = {
  /** The accepted echo (`message.accepted`): the user's message as persisted. */
  success: TEMPLATE_USER,
  error: apiError('rate_limited', 'Too many messages; retry in a few seconds.', 'mock-req-send-message', true),
} satisfies MockMutationVariants<Message>;

export const regenerateMessageMutation = {
  /** The replacement placeholder (`message.created`), which keeps the replaced message's position. */
  success: TEMPLATE_ASSISTANT,
  error: apiError('unavailable', 'The model is temporarily unavailable.', 'mock-req-regenerate-message', true),
} satisfies MockMutationVariants<Message>;

/** Cancel answers 204 (null); its error is the server refusing (the reply already finished). */
export const cancelMessageMutation = {
  success: null,
  error: apiError('conflict', 'The response already finished.', 'mock-req-cancel-message', false),
} satisfies MockMutationVariants<null>;

export const sendMessageStream = streamVariants(STREAM_REPLY_TEXT.send, {
  accepted: true,
  errorBeforeStart: sendMessageMutation.error,
  midStreamError: STREAM_DROPPED,
}) satisfies MockStreamVariants;

export const regenerateMessageStream = streamVariants(STREAM_REPLY_TEXT.regenerate, {
  accepted: false,
  errorBeforeStart: regenerateMessageMutation.error,
  midStreamError: STREAM_DROPPED,
}) satisfies MockStreamVariants;

/** Replies from a reasoning model (REASONING_MODEL_IDS): reasoning, a web search and citations, then the text. */
export const sendReasoningStream = streamVariants(REASONING_REPLY.text, {
  accepted: true,
  errorBeforeStart: sendMessageMutation.error,
  midStreamError: STREAM_DROPPED,
  parts: REASONING_PARTS,
}) satisfies MockStreamVariants;

export const regenerateReasoningStream = streamVariants(REASONING_REPLY.text, {
  accepted: false,
  errorBeforeStart: regenerateMessageMutation.error,
  midStreamError: STREAM_DROPPED,
  parts: REASONING_PARTS,
}) satisfies MockStreamVariants;

export const editMessageMutation = {
  /** The accepted echo (`message.accepted`): the edited copy of the user's message. */
  success: TEMPLATE_USER,
  error: apiError('rate_limited', 'Too many messages; retry in a few seconds.', 'mock-req-edit-message', true),
} satisfies MockMutationVariants<Message>;

/** Edit streams like send: the edited copy is accepted, then the new reply streams. */
export const editMessageStream = streamVariants(STREAM_REPLY_TEXT.send, {
  accepted: true,
  errorBeforeStart: editMessageMutation.error,
  midStreamError: STREAM_DROPPED,
}) satisfies MockStreamVariants;

// ── the chat canvas ───────────────────────────────────────────────────────────────────────────────

/**
 * The chat canvas's replies (src/features/chat/canvas; src/api/worker/mock/canvas.ts plays them). A message that
 * asks for a draft ("draft a launch plan") gets a reply that writes a new document; one that asks to make the
 * document in context shorter (the request's `documentId`) gets a reply that edits it: a new version. The reply's
 * `document` part names the template document; the backend binds it to the real one. Deterministic for e2e.
 */
export const CANVAS_REPLY = {
  /** A message asking for a draft. */
  draftAsk: /\bdraft\b/i,
  /** A message asking to shorten the document in context. */
  shortenAsk: /\bshort(?:er|en)\b/i,
  templateDocumentId: 'doc-template-canvas',
  title: 'Launch plan',
  body: [
    '# Launch plan',
    '',
    '## Goals',
    '',
    '- Reach 2,000 active teams in the first month.',
    '- Keep the support queue under a day’s wait.',
    '',
    '## Audience',
    '',
    'Small product teams who already write their specs and notes in markdown.',
    '',
    '## Timeline',
    '',
    '1. **Week 1:** private preview with ten design partners.',
    '2. **Week 3:** public beta, with a waitlist.',
    '3. **Week 6:** general availability and the launch post.',
    '',
    '## Channels',
    '',
    '- The launch post and a short demo video.',
    '- A newsletter to the waitlist.',
    '- Talks at two community meetups.',
    '',
    '## Risks',
    '',
    '> Onboarding is the weak spot: if the first document takes more than five minutes, people leave.',
  ].join('\n'),
  shorterBody: [
    '# Launch plan',
    '',
    '- **Goal:** 2,000 active teams in the first month.',
    '- **Who:** small product teams who write in markdown.',
    '- **When:** preview in week 1, beta in week 3, launch in week 6.',
  ].join('\n'),
  draftText:
    'Here is a first draft of the launch plan. It is open beside our conversation: edit it there, or ask me to change it.',
  editText: 'Done: I cut it down to the essentials. The longer version is still in its history.',
  draftSummary: 'A launch plan in five sections: goals, audience, timeline, channels and risks.',
  editSummary: 'Shortened to three lines.',
} as const;

/** The reply's `document` part as the scripts carry it (the backend binds id, title and version). */
function canvasPart(action: 'created' | 'edited'): MessagePart {
  return {
    type: 'document',
    documentId: CANVAS_REPLY.templateDocumentId,
    action,
    title: CANVAS_REPLY.title,
    version: 1,
    summary: action === 'created' ? CANVAS_REPLY.draftSummary : CANVAS_REPLY.editSummary,
  };
}

/** A draft's `document` part as a script carries it (a chat on sessions' reply: src/api/worker/mock/code.ts). */
export const canvasDraftPart = (): MessagePart => canvasPart('created');

/** An edit's `document` part (the document in context made shorter), as a chat on sessions' reply carries it. */
export const canvasEditPart = (): MessagePart => canvasPart('edited');

/** The text, then the document: the part arrives once the reply has said what it is doing. */
function canvasParts(action: 'created' | 'edited'): StreamedParts {
  const part = canvasPart(action);
  return { before: [], after: [partEvent(0, part)], final: (text) => [{ type: 'text', text }, part] };
}

/**
 * A send's reply that streams `text`, then plays one structured `part` (bound to the real record by the backend when
 * it plays: a document, a generation) and ends with both: the canvas's replies and the image replies use it.
 */
export function partReplyStream(text: string, part: MessagePart): MockStreamVariants {
  return streamVariants(text, {
    accepted: true,
    errorBeforeStart: sendMessageMutation.error,
    midStreamError: STREAM_DROPPED,
    parts: { before: [], after: [partEvent(0, part)], final: (content) => [{ type: 'text', text: content }, part] },
  });
}

/** A reply that writes a new document (send only). */
export const canvasDraftStream = streamVariants(CANVAS_REPLY.draftText, {
  accepted: true,
  errorBeforeStart: sendMessageMutation.error,
  midStreamError: STREAM_DROPPED,
  parts: canvasParts('created'),
}) satisfies MockStreamVariants;

/** A reply that edits the document in context (send only). */
export const canvasEditStream = streamVariants(CANVAS_REPLY.editText, {
  accepted: true,
  errorBeforeStart: sendMessageMutation.error,
  midStreamError: STREAM_DROPPED,
  parts: canvasParts('edited'),
}) satisfies MockStreamVariants;

// ── media ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * A proxied image as the mock serves it: bytes (base64) the worker turns into a Blob. The type is one the
 * real proxy may answer (MEDIA_PROXY_TYPES), so the mock never serves what HttpBackend would refuse.
 */
export interface MockMedia {
  readonly mimeType: MediaProxyType;
  readonly base64: string;
}

/**
 * The bundled placeholder returned for every `GET /v1/media/proxy?url=…`: a 160×90 PNG (a sun over two
 * hills) in one mid-grey at partial opacity, so it reads on any brand and in both schemes. `empty` is a
 * 1×1 transparent PNG.
 */
export const proxyMediaMock = {
  populated: {
    mimeType: 'image/png',
    base64:
      'iVBORw0KGgoAAAANSUhEUgAAAKAAAABaAgMAAABCqLXBAAAACVBMVEWAgICAgICAgIBLGpQ9AAAAA3RSTlMmgHM0OUZBAAABEklEQVR42u3TsQ3DIBAFUBspzfVZgik8QoqwD6NQWjdlhAEbDjC/cJEopv6+d/qYabrPfe7zRef5xnKzMQs20BhspDHGXBqcfXC5Mvjwwde/Ba/v8fq7xn8z+MeFn8JvHGXBIDkwqFcwyAzKzJitmVdQxmzyQYvJxZLdVplLu9eqCkE7bFWHoMs+tCfyUVCv1SgfY3qtUgq67EPbl/cxJMqq5FSQLhZuyHFMVVYlxzEkymrIwdairIa8eVVZ4lp2T5bVlL2tmZs2lUGrij16MrOTZbXK2TzN3LSFLPboy2KPviz2AOXicZwHHSZnthoE88eB2aNcsodysmkcdJgcbUAONiFBh8mbDcneJizoxtcS7Q+8x4hVichQBAAAAABJRU5ErkJggg==',
  },
  empty: {
    mimeType: 'image/png',
    base64:
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAgMAAABieywaAAAAA1BMVEWAgICQdD0xAAAAAXRSTlMAQObYZgAAAApJREFUeNpjYAAAAAIAAeUn3vwAAAAASUVORK5CYII=',
  },
  error: apiError('not_found', 'The remote image could not be fetched.', 'mock-req-proxy-media', false),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<MockMedia>;

/** The part kinds an imported chat's turn keeps of a reply (documents, apps and sources beside words and reasoning). */
export const IMPORTED_REPLY_PART_TYPES: readonly string[] = ['text', 'thinking', 'document', 'app', 'citation'];

/** What an imported turn's id gets for the person's words: `<turn>:in`. */
export const IMPORTED_WORDS_SUFFIX = ':in';

/**
 * Stub data for the coordination room (A2.41): ALL of its mock data, keyed by endpoint id. The populated project room
 * has two agents and a person talking: the build agent claimed vega for the full suite, the docs agent read it and went
 * to lyra instead, the person asked everyone to keep off main, and the docs agent handed a page over. The organisation
 * room has a need. Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type { RoomPost, RoomPostResult, RoomView } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

/** The id of the n-th post the mock room makes (posts, releases). */
export const mockRoomPostId = (n: number): string => `room-post-mock-${String(n)}`;

export const MOCK_ROOM_BUILD_SESSION = 'session-room-build';
export const MOCK_ROOM_DOCS_SESSION = 'session-room-docs';
const PERSON = 'user-mock';

const agent = (name: string, sessionId: string) => ({ kind: 'agent' as const, name, personId: PERSON, sessionId });

/** A release naming no claim in the room answers this, as the server does. */
export const NO_SUCH_ROOM_CLAIM = apiError('not_found', 'No such claim in this room.', 'mock-req-room-claim', false);

export const MOCK_ROOM_CLAIM: RoomPost = {
  id: 'room-post-claim-vm',
  scope: 'project',
  kind: 'claim',
  author: agent('build-agent', MOCK_ROOM_BUILD_SESSION),
  text: 'The full test suite (about 40 minutes).',
  resource: { kind: 'machine', name: 'vega' },
  expiresAt: at(-30),
  forAgent: null,
  releases: null,
  state: 'active',
  at: at(10),
};

const POSTS: readonly RoomPost[] = [
  MOCK_ROOM_CLAIM,
  {
    id: 'room-post-claim-ccci',
    scope: 'project',
    kind: 'claim',
    author: agent('docs-agent', MOCK_ROOM_DOCS_SESSION),
    text: 'vega is taken; the docs build runs here.',
    resource: { kind: 'machine', name: 'lyra' },
    expiresAt: at(-15),
    forAgent: null,
    releases: null,
    state: 'active',
    at: at(8),
  },
  {
    id: 'room-post-person',
    scope: 'project',
    kind: 'text',
    author: { kind: 'person', name: 'Sam Rivera', personId: PERSON, sessionId: null },
    text: 'Keep off main until the release is cut at 15:00.',
    resource: null,
    expiresAt: null,
    forAgent: null,
    releases: null,
    state: null,
    at: at(5),
  },
  {
    id: 'room-post-handoff',
    scope: 'project',
    kind: 'handoff',
    author: agent('docs-agent', MOCK_ROOM_DOCS_SESSION),
    text: 'The API page needs the new endpoints; build-agent knows them best.',
    resource: { kind: 'path', name: 'docs/api' },
    expiresAt: null,
    forAgent: 'build-agent',
    releases: null,
    state: null,
    at: at(2),
  },
];

export const SAMPLE_ROOM: RoomView = {
  projectId: SAMPLE_PROJECT_ID,
  scope: 'project',
  posts: POSTS,
  holding: POSTS.filter((post) => post.state === 'active'),
  lead: { sessionId: MOCK_ROOM_BUILD_SESSION, name: 'build-agent' },
  agents: [
    { sessionId: MOCK_ROOM_BUILD_SESSION, name: 'build-agent', yours: true },
    { sessionId: MOCK_ROOM_DOCS_SESSION, name: 'docs-agent', yours: true },
  ],
  olderCursor: null,
  canLead: true,
  you: PERSON,
};

export const EMPTY_ROOM: RoomView = {
  ...SAMPLE_ROOM,
  posts: [],
  holding: [],
  lead: null,
  agents: [],
};

const POSTED: RoomPost = {
  id: 'room-post-new',
  scope: 'project',
  kind: 'text',
  author: { kind: 'person', name: 'Sam Rivera', personId: PERSON, sessionId: null },
  text: 'Thanks, all.',
  resource: null,
  expiresAt: null,
  forAgent: null,
  releases: null,
  state: null,
  at: at(0),
};

export function createRoomMocks() {
  return {
    getCodeRoom: {
      populated: SAMPLE_ROOM,
      empty: EMPTY_ROOM,
      error: apiError('unavailable', 'The room is temporarily unavailable.', 'mock-req-room', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<RoomView>,
    postToCodeRoom: {
      success: { post: POSTED, heldBy: null },
      error: apiError(
        'validation',
        'The room informs: approve or answer in the prompt itself.',
        'mock-req-room-post',
        false,
      ),
    } satisfies MockMutationVariants<RoomPostResult>,
    releaseCodeRoomClaim: {
      success: {
        ...POSTED,
        id: 'room-post-release',
        kind: 'release',
        text: '',
        resource: MOCK_ROOM_CLAIM.resource,
        releases: MOCK_ROOM_CLAIM.id,
      },
      error: apiError(
        'forbidden',
        'Only its holder, the lead or a person who works on the project releases it.',
        'mock-req-room-release',
        false,
      ),
    } satisfies MockMutationVariants<RoomPost>,
    setCodeRoomLead: {
      success: SAMPLE_ROOM,
      error: apiError('forbidden', 'A person who works on the project names the lead.', 'mock-req-room-lead', false),
    } satisfies MockMutationVariants<RoomView>,
    // @gen:mock-variants
  };
}

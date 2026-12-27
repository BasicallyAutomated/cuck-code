/**
 * Stub data for calls (the call endpoints and the simulation in src/api/worker/mock/calls.ts): the pacing of the
 * others answering and speaking, how long an unanswered call rings, and the variants. The mock has no media server:
 * its ICE server list is empty and the app plays the others from local loopback streams (docs/recipes/
 * connect-media-backends.md). ALL call mock data lives here.
 */
import type { ApiError, Call, IceServer } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { MOCK_ME } from './people.mock.ts';
import { MOCK_DIRECT_CONVERSATION, MOCK_DIRECT_PERSON } from './realtime.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

/** No media server in the mock: no STUN or TURN servers. */
export const MOCK_ICE_SERVERS: readonly IceServer[] = [];

/** Pacing (before `latencyScale`). */
export const CALL_TIMING = {
  /** Until the first of the others answers, then this much more between each next one. */
  answerMs: 1_400,
  staggerMs: 700,
  /** How often the active speaker changes. */
  speakingMs: 2_200,
  /** An incoming call nobody answers is missed after this long. */
  ringMs: 30_000,
} as const;

/** Where an incoming call comes from when the dev hook names no conversation. */
export const INCOMING_CALL_FROM = { conversation: MOCK_DIRECT_CONVERSATION, person: MOCK_DIRECT_PERSON } as const;

const SAMPLE: Call = {
  id: 'call-sample',
  conversationId: MOCK_DIRECT_CONVERSATION.id,
  media: 'video',
  state: 'active',
  callerId: MOCK_ME.id,
  participants: [
    { personId: MOCK_ME.id, state: 'joined', muted: false, camera: true, screen: false },
    { personId: MOCK_DIRECT_PERSON.id, state: 'joined', muted: false, camera: true, screen: false },
  ],
  startedAt: new Date(MOCK_EPOCH_MS).toISOString(),
  answeredAt: new Date(MOCK_EPOCH_MS).toISOString(),
  endedAt: null,
  iceServers: MOCK_ICE_SERVERS,
};

export const CALL_ERRORS = {
  callNotFound: apiError('not_found', 'Call not found.', 'mock-req-not-found-call', false),
  nobodyToCall: apiError(
    'validation',
    'There is nobody else in this conversation to call.',
    'mock-req-call-nobody',
    false,
  ),
} as const satisfies Readonly<Record<string, ApiError>>;

const failed = (what: string, requestId: string) => apiError('unavailable', `Could not ${what}.`, requestId, true);

export function createCallsMocks() {
  return {
    startCall: { success: SAMPLE, error: failed('start the call', 'mock-req-start-call') },
    getCall: {
      populated: SAMPLE,
      empty: { ...SAMPLE, participants: [] },
      error: failed('load the call', 'mock-req-get-call'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<Call>,
    answerCall: { success: SAMPLE, error: failed('answer the call', 'mock-req-answer-call') },
    declineCall: { success: SAMPLE, error: failed('decline the call', 'mock-req-decline-call') },
    leaveCall: { success: SAMPLE, error: failed('leave the call', 'mock-req-leave-call') },
    updateCallMedia: { success: SAMPLE, error: failed('change your camera or microphone', 'mock-req-call-media') },
  } satisfies {
    readonly getCall: MockVariants<Call>;
    readonly startCall: MockMutationVariants<Call>;
    readonly answerCall: MockMutationVariants<Call>;
    readonly declineCall: MockMutationVariants<Call>;
    readonly leaveCall: MockMutationVariants<Call>;
    readonly updateCallMedia: MockMutationVariants<Call>;
  };
}

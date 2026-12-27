/**
 * Calls (messenger mode, capability `media.calls`): audio and video calls in a conversation, through a media server
 * (an SFU). The REST endpoints change the call's state; WebRTC negotiation travels over the realtime connection:
 * the client sends its offer and ICE candidates as `call.signal` actions, the server answers with `call.signal`
 * events (its answer, its candidates, and a new offer whenever someone's tracks change). Who is speaking comes from
 * the server too (`call.speaking`), the way SFUs report active speakers. TURN/STUN servers come with each call
 * (`iceServers`, TURN credentials short-lived). The backend checklist: docs/recipes/connect-media-backends.md.
 */
import type { ApiErrorBody } from './errors.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type CallMedia = 'audio' | 'video';

/** `ringing` until someone answers, `active` while two or more are in it, then `ended`. */
export type CallState = 'ringing' | 'active' | 'ended';

/** One person's place in a call. */
export type CallParticipantState = 'ringing' | 'joined' | 'left' | 'declined' | 'missed';

/** How a call shows in the conversation's history (a `call` message part): still going, or how it ended. */
export type CallLogOutcome = 'ongoing' | 'completed' | 'missed' | 'declined' | 'cancelled';

/** A STUN or TURN server (RTCIceServer). TURN credentials are short-lived and per call. */
export interface IceServer {
  readonly urls: readonly string[];
  readonly username?: string;
  readonly credential?: string;
}

export interface CallParticipant {
  readonly personId: Id;
  readonly state: CallParticipantState;
  readonly muted: boolean;
  readonly camera: boolean;
  readonly screen: boolean;
  /** The id of the MediaStream carrying their microphone and camera on the client's peer connection. */
  readonly streamId?: string;
  /** The id of the MediaStream carrying their shared screen, while they share one. */
  readonly screenStreamId?: string;
}

export interface Call {
  readonly id: Id;
  readonly conversationId: Id;
  readonly media: CallMedia;
  readonly state: CallState;
  /** Who started it. */
  readonly callerId: Id;
  /** Everyone invited, the caller included. */
  readonly participants: readonly CallParticipant[];
  readonly startedAt: IsoTimestamp;
  /** When the first person answered (null: nobody yet). */
  readonly answeredAt: IsoTimestamp | null;
  readonly endedAt: IsoTimestamp | null;
  readonly iceServers: readonly IceServer[];
}

export interface StartCallRequest {
  readonly media: CallMedia;
}

/** Answer with or without the camera (a video call may be answered by voice only). */
export interface AnswerCallRequest {
  readonly camera: boolean;
}

/** The user's own media state in the call. */
export interface CallMediaPatch {
  readonly muted?: boolean;
  readonly camera?: boolean;
  readonly screen?: boolean;
}

/** WebRTC negotiation, between the client and the media server. */
export type CallSignal =
  | { readonly kind: 'offer' | 'answer'; readonly sdp: string }
  | {
      readonly kind: 'ice';
      readonly candidate: string;
      readonly sdpMid: string | null;
      readonly sdpMLineIndex: number | null;
    };

/** Server events about calls (part of RealtimeEvent). */
export type CallEvent =
  /** Someone calls the user (they are a `ringing` participant). */
  | { readonly type: 'call.ringing'; readonly call: Call }
  /** Who is in it, their media, the state. */
  | { readonly type: 'call.updated'; readonly call: Call }
  | { readonly type: 'call.ended'; readonly call: Call }
  /** The media server's side of the negotiation. */
  | { readonly type: 'call.signal'; readonly callId: Id; readonly signal: CallSignal }
  /** Who is speaking now (an SFU's active speakers; empty: nobody). */
  | { readonly type: 'call.speaking'; readonly callId: Id; readonly personIds: readonly Id[] }
  /** The call failed on the server's side (the media server is unreachable). */
  | { readonly type: 'call.error'; readonly callId: Id; readonly error: ApiErrorBody };

/** What the client sends about calls over realtime (part of RealtimeAction). */
export interface CallAction {
  readonly type: 'call.signal';
  readonly callId: Id;
  readonly signal: CallSignal;
}

export const callsApi = defineApi({
  endpoints: {
    /** Rings everyone else in the conversation; answers the call (`ringing`) with its ICE servers. */
    startCall: endpoint.post('/v1/conversations/:conversationId/calls').body<StartCallRequest>().returns<Call>(),
    getCall: endpoint.get('/v1/calls/:callId').returns<Call>(),
    answerCall: endpoint.post('/v1/calls/:callId/answer').body<AnswerCallRequest>().returns<Call>(),
    declineCall: endpoint.post('/v1/calls/:callId/decline').returns<Call>(),
    /** Leaves (or, while it rings, cancels) the call; the last one out ends it. */
    leaveCall: endpoint.post('/v1/calls/:callId/leave').returns<Call>(),
    updateCallMedia: endpoint.patch('/v1/calls/:callId/me').body<CallMediaPatch>().returns<Call>(),
  },
  client: ({ request }) => ({
    startCall: (conversationId: Id, body: StartCallRequest, options?: RequestOptions) =>
      request('startCall', { path: { conversationId }, body }, options),
    getCall: (callId: Id, options?: RequestOptions) => request('getCall', { path: { callId } }, options),
    answerCall: (callId: Id, body: AnswerCallRequest, options?: RequestOptions) =>
      request('answerCall', { path: { callId }, body }, options),
    declineCall: (callId: Id, options?: RequestOptions) => request('declineCall', { path: { callId } }, options),
    leaveCall: (callId: Id, options?: RequestOptions) => request('leaveCall', { path: { callId } }, options),
    updateCallMedia: (callId: Id, body: CallMediaPatch, options?: RequestOptions) =>
      request('updateCallMedia', { path: { callId }, body }, options),
  }),
});

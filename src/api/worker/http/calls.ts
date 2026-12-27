/** Calls over HTTP and realtime (contract: src/api/contract/calls.ts): the answers' and the events' schemas. */
import * as z from 'zod';
import type {
  CallEvent,
  CallLogOutcome,
  CallMedia,
  CallParticipantState,
  CallState,
  callsApi,
} from '../../contract/index.ts';
import { apiErrorBodySchema, exactPartial, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const CALL_ENUMS = {
  media: ['audio', 'video'] as const satisfies readonly CallMedia[],
  state: ['ringing', 'active', 'ended'] as const satisfies readonly CallState[],
  participant: ['ringing', 'joined', 'left', 'declined', 'missed'] as const satisfies readonly CallParticipantState[],
  outcome: ['ongoing', 'completed', 'missed', 'declined', 'cancelled'] as const satisfies readonly CallLogOutcome[],
  negotiation: ['offer', 'answer'] as const,
} as const;

const EVENT = {
  ringing: 'call.ringing',
  updated: 'call.updated',
  ended: 'call.ended',
  signal: 'call.signal',
  speaking: 'call.speaking',
  error: 'call.error',
} as const satisfies Readonly<Record<string, CallEvent['type']>>;
const SIGNAL = { ice: 'ice' } as const;

export const iceServerSchema = z
  .object({
    urls: z.array(z.string().min(1)).readonly(),
    ...exactPartial({ username: z.string(), credential: z.string() }),
  })
  .readonly();

export const callParticipantSchema = z
  .object({
    personId: id,
    state: z.enum(CALL_ENUMS.participant),
    muted: z.boolean(),
    camera: z.boolean(),
    screen: z.boolean(),
    ...exactPartial({ streamId: z.string().min(1), screenStreamId: z.string().min(1) }),
  })
  .readonly();

export const callSchema = z
  .object({
    id,
    conversationId: id,
    media: z.enum(CALL_ENUMS.media),
    state: z.enum(CALL_ENUMS.state),
    callerId: id,
    participants: z.array(callParticipantSchema).readonly(),
    startedAt: timestamp,
    answeredAt: timestamp.nullable(),
    endedAt: timestamp.nullable(),
    iceServers: z.array(iceServerSchema).readonly(),
  })
  .readonly();

export const startCallRequestSchema = z.object({ media: z.enum(CALL_ENUMS.media) }).readonly();
export const answerCallRequestSchema = z.object({ camera: z.boolean() }).readonly();
export const callMediaPatchSchema = z
  .object(exactPartial({ muted: z.boolean(), camera: z.boolean(), screen: z.boolean() }))
  .readonly();

export const callSignalSchema = z.union([
  z.object({ kind: z.enum(CALL_ENUMS.negotiation), sdp: z.string().min(1) }).readonly(),
  z
    .object({
      kind: z.literal(SIGNAL.ice),
      candidate: z.string(),
      sdpMid: z.string().nullable(),
      sdpMLineIndex: z.number().int().nonnegative().nullable(),
    })
    .readonly(),
]);

/** The call events, for the realtime frame schema (./realtime.ts). */
export const callEventSchemas = [
  z.object({ type: z.literal(EVENT.ringing), call: callSchema }).readonly(),
  z.object({ type: z.literal(EVENT.updated), call: callSchema }).readonly(),
  z.object({ type: z.literal(EVENT.ended), call: callSchema }).readonly(),
  z.object({ type: z.literal(EVENT.signal), callId: id, signal: callSignalSchema }).readonly(),
  z.object({ type: z.literal(EVENT.speaking), callId: id, personIds: z.array(id).readonly() }).readonly(),
  z.object({ type: z.literal(EVENT.error), callId: id, error: apiErrorBodySchema }).readonly(),
] as const;

export const callsHttp = {
  startCall: callSchema,
  getCall: callSchema,
  answerCall: callSchema,
  declineCall: callSchema,
  leaveCall: callSchema,
  updateCallMedia: callSchema,
} satisfies HttpRoutesFor<typeof callsApi>;

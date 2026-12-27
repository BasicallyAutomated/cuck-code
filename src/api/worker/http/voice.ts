/** Voice mode over HTTP and realtime (contract: src/api/contract/voice.ts): the answers' and the events' schemas. */
import * as z from 'zod';
import type { VoiceEvent, VoiceServerState, voiceApi } from '../../contract/index.ts';
import { apiErrorBodySchema, count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const STATES = ['listening', 'thinking', 'speaking'] as const satisfies readonly VoiceServerState[];
const EVENT = {
  state: 'voice.state',
  transcript: 'voice.transcript',
  audio: 'voice.audio',
  error: 'voice.error',
} as const satisfies Readonly<Record<string, VoiceEvent['type']>>;
const SPEAKERS = ['user', 'assistant'] as const;
const OUTPUT = { encoding: 'pcm16' } as const;

export const voiceOptionSchema = z.object({ id, name: z.string(), description: z.string() }).readonly();

export const voiceListSchema = z
  .object({ voices: z.array(voiceOptionSchema).readonly(), defaultVoiceId: id })
  .readonly();

export const startVoiceSessionRequestSchema = z
  .object({
    conversationId: id.exactOptional(),
    voiceId: id.exactOptional(),
    speed: z.number().min(0.5).max(2),
    inputMimeType: z.string().min(1),
  })
  .readonly();

export const voiceSessionSchema = z
  .object({
    id,
    conversationId: id,
    voiceId: id,
    speed: z.number().min(0.5).max(2),
    output: z.object({ encoding: z.literal(OUTPUT.encoding), sampleRate: z.number().int().positive() }).readonly(),
    startedAt: timestamp,
  })
  .readonly();

/** The largest recording a voice turn sends, base64 (about 6 MB of audio: far past five minutes of speech). */
export const TRANSCRIBE_AUDIO_MAX_CHARS = 8_000_000;

/** The longest recording length a voice turn states (an hour: far past the app's own cap on a turn). */
export const TRANSCRIBE_DURATION_MAX_MS = 3_600_000;

export const transcribeSpeechRequestSchema = z
  .object({
    audio: z.base64().min(1).max(TRANSCRIBE_AUDIO_MAX_CHARS),
    mimeType: z.string().regex(/^audio\/[\w.+-]+$/),
    language: z.string().min(2).max(35).exactOptional(),
    durationMs: z.number().int().min(0).max(TRANSCRIBE_DURATION_MAX_MS).exactOptional(),
  })
  .readonly();

export const transcriptionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string() }).readonly(),
  z.object({ kind: z.literal('no-account') }).readonly(),
]);

export const voiceSessionSummarySchema = z.object({ id, conversationId: id, turns: count }).readonly();

/** The voice events, for the realtime frame schema (./realtime.ts). */
export const voiceEventSchemas = [
  z.object({ type: z.literal(EVENT.state), sessionId: id, state: z.enum(STATES) }).readonly(),
  z
    .object({
      type: z.literal(EVENT.transcript),
      sessionId: id,
      turnId: id,
      speaker: z.enum(SPEAKERS),
      text: z.string(),
      final: z.boolean(),
    })
    .readonly(),
  z.object({ type: z.literal(EVENT.audio), sessionId: id, turnId: id, seq: count, data: z.base64() }).readonly(),
  z.object({ type: z.literal(EVENT.error), sessionId: id, error: apiErrorBodySchema }).readonly(),
] as const;

export const voiceHttp = {
  listVoices: voiceListSchema,
  startVoiceSession: voiceSessionSchema,
  endVoiceSession: voiceSessionSummarySchema,
  transcribeSpeech: transcriptionSchema,
} satisfies HttpRoutesFor<typeof voiceApi>;

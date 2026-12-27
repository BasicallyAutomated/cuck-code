/**
 * Voice mode (capability `media.voiceMode`): talking with the assistant. A session is started over REST; audio then
 * streams both ways over the realtime connection:
 *  - up: the microphone in SEGMENTS (one per push-to-talk press, or one hands-free stretch), each a complete encoded
 *    stream (`inputMimeType`, e.g. WebM/Opus) from its own header, sent as base64 `voice.audio` actions in order;
 *    `voice.commit` ends the user's turn (push-to-talk released, or the client's voice detector heard silence);
 *  - down: the server's speech-to-text as `voice.transcript` events (the turn's words so far, replaced as they grow),
 *    the reply's words the same way, its speech as `voice.audio` events (16-bit PCM, `output`), and `voice.state`.
 * `voice.interrupt` stops the reply (the user talked over it: barge-in). Each finished turn is saved in the
 * conversation as a message. Speech-to-text and text-to-speech providers: docs/recipes/connect-media-backends.md.
 *
 * A chat's voice turn (capability `media.sessionVoice`, src/app/chat-surface/voice) needs none of that: one finished
 * recording goes up (`transcribeSpeech`), its words come back and are sent as an ordinary message; the reply is
 * read aloud on the device.
 */
import type { ApiErrorBody } from './errors.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** A voice the assistant can speak with. Text fields are data. */
export interface VoiceOption {
  readonly id: Id;
  readonly name: string;
  readonly description: string;
}

export interface VoiceList {
  readonly voices: readonly VoiceOption[];
  /** The one used when a session names none. */
  readonly defaultVoiceId: Id;
}

/** The speech the server sends: mono 16-bit little-endian PCM at `sampleRate` Hz. */
export interface VoiceOutputFormat {
  readonly encoding: 'pcm16';
  readonly sampleRate: number;
}

export interface StartVoiceSessionRequest {
  /** Talk in this conversation (absent: the server starts a new one). */
  readonly conversationId?: Id;
  readonly voiceId?: Id;
  /** Speaking rate, 0.5–2 (the server's text-to-speech applies it: no pitch change). */
  readonly speed: number;
  /** The container and codec of the microphone segments (`audio/webm;codecs=opus`). */
  readonly inputMimeType: string;
}

export interface VoiceSession {
  readonly id: Id;
  readonly conversationId: Id;
  readonly voiceId: Id;
  readonly speed: number;
  readonly output: VoiceOutputFormat;
  readonly startedAt: IsoTimestamp;
}

/** What ending a session answers: how many turns it saved in the conversation. */
export interface VoiceSessionSummary {
  readonly id: Id;
  readonly conversationId: Id;
  readonly turns: number;
}

/** Where the conversation is, as the server sees it. */
export type VoiceServerState = 'listening' | 'thinking' | 'speaking';

/** Server events of a voice session (part of RealtimeEvent). */
export type VoiceEvent =
  | { readonly type: 'voice.state'; readonly sessionId: Id; readonly state: VoiceServerState }
  /** A turn's words so far (replace, do not append); `final` once the turn is complete. */
  | {
      readonly type: 'voice.transcript';
      readonly sessionId: Id;
      readonly turnId: Id;
      readonly speaker: 'user' | 'assistant';
      readonly text: string;
      readonly final: boolean;
    }
  /** A chunk of the reply's speech (base64 of `output`-format bytes), in `seq` order within the turn. */
  | {
      readonly type: 'voice.audio';
      readonly sessionId: Id;
      readonly turnId: Id;
      readonly seq: number;
      readonly data: string;
    }
  | { readonly type: 'voice.error'; readonly sessionId: Id; readonly error: ApiErrorBody };

/** What the client sends in a voice session over realtime (part of RealtimeAction). */
export type VoiceAction =
  /** A chunk of a microphone segment (base64), in `seq` order; `segment` counts from 0. */
  | {
      readonly type: 'voice.audio';
      readonly sessionId: Id;
      readonly segment: number;
      readonly seq: number;
      readonly data: string;
    }
  /** The user's turn is over: answer it. */
  | { readonly type: 'voice.commit'; readonly sessionId: Id; readonly segment: number }
  /** Stop the reply now (the user talked over it). */
  | { readonly type: 'voice.interrupt'; readonly sessionId: Id }
  /** Change the voice or the speed from the next sentence on. */
  | { readonly type: 'voice.config'; readonly sessionId: Id; readonly voiceId: Id; readonly speed: number };

/** One finished recording to turn into words (a chat's voice turn). */
export interface TranscribeSpeechRequest {
  /** The recording (base64): a whole file in `mimeType`'s container, from its own header. At most 5 minutes. */
  readonly audio: string;
  /** Its container's type essence (`audio/webm`, `audio/ogg`, `audio/mp4`). */
  readonly mimeType: string;
  /** The language the person speaks (BCP 47, the app's locale), as a hint; absent: heard from the audio. */
  readonly language?: string;
  /** The recording's length by the recorder's clock: the ledger prices speech-to-text per audio minute. */
  readonly durationMs?: number;
}

/** What a recording said, or why it could not be heard. */
export type Transcription =
  /** Its words (empty when nothing was said). */
  | { readonly kind: 'text'; readonly text: string }
  /** None of the person's AI accounts turns speech into text (a Fireworks account does). */
  | { readonly kind: 'no-account' };

export const voiceApi = defineApi({
  endpoints: {
    listVoices: endpoint.get('/v1/voice/voices').returns<VoiceList>(),
    startVoiceSession: endpoint.post('/v1/voice/sessions').body<StartVoiceSessionRequest>().returns<VoiceSession>(),
    /** Ends the session (the reply in flight stops); answers what it saved. */
    endVoiceSession: endpoint.delete('/v1/voice/sessions/:sessionId').returns<VoiceSessionSummary>(),
    /** A chat's voice turn: the words of one finished recording, heard by the person's speech-to-text account. */
    transcribeSpeech: endpoint
      .post('/v1/voice/transcriptions')
      .body<TranscribeSpeechRequest>()
      .returns<Transcription>(),
  },
  client: ({ request }) => ({
    listVoices: (options?: RequestOptions) => request('listVoices', {}, options),
    startVoiceSession: (body: StartVoiceSessionRequest, options?: RequestOptions) =>
      request('startVoiceSession', { body }, options),
    endVoiceSession: (sessionId: Id, options?: RequestOptions) =>
      request('endVoiceSession', { path: { sessionId } }, options),
    transcribeSpeech: (body: TranscribeSpeechRequest, options?: RequestOptions) =>
      request('transcribeSpeech', { body }, options),
  }),
});

/**
 * Stub data for voice mode (the voice endpoints and the realtime simulation in src/api/worker/mock/voice.ts): the
 * voices, what the mock "hears" (it has no speech-to-text: each turn it hears the next line here) and what it
 * answers, the pacing, and the speech itself: a soft hum per word made here (no recorded voice ships), pitched per
 * voice. ALL voice mock data lives here.
 */
import type { ApiError, Transcription, VoiceList, VoiceSession, VoiceSessionSummary } from '../api/contract/index.ts';
import { MOCK_CONVERSATION_IDS, MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

export const VOICE_LIST: VoiceList = {
  voices: [
    { id: 'voice-breeze', name: 'Breeze', description: 'Calm and even' },
    { id: 'voice-harbour', name: 'Harbour', description: 'Warm and low' },
    { id: 'voice-lumen', name: 'Lumen', description: 'Bright and quick' },
  ],
  defaultVoiceId: 'voice-breeze',
};

/** Each voice's pitch (Hz) for the generated hum. */
export const VOICE_PITCH: Readonly<Record<string, number>> = {
  'voice-breeze': 190,
  'voice-harbour': 130,
  'voice-lumen': 240,
};

/** The speech format the mock sends (16-bit PCM, mono). */
export const VOICE_OUTPUT = { encoding: 'pcm16', sampleRate: 16_000 } as const;

/** What the mock hears, turn after turn (it cannot transcribe). */
/** What a chat's voice turn "hears" (the mock has no speech-to-text): each recording, the next line. */
export const VOICE_TURN_HEARD: readonly string[] = [
  'Can you run the tests and tell me what fails?',
  'Fix the first one, then show me the diff.',
];

export const VOICE_HEARD: readonly string[] = [
  'What is a good way to start a calm morning?',
  'And if I only have ten minutes?',
  'Thanks, that sounds doable.',
];

/** What the assistant says back, turn after turn. */
export const VOICE_REPLIES: readonly string[] = [
  'Start slowly. Open a window, drink a glass of water, and give yourself a few quiet minutes before you look at a screen. A short walk or some stretching helps too.',
  'Then keep it simple: two minutes of slow breathing, a glass of water, and one small thing you are looking forward to today.',
  'It is. Enjoy your morning, and tell me how it goes.',
];

/** The title of a conversation a voice session starts by itself (none was named). */
export const VOICE_CONVERSATION_TITLE = 'Voice conversation';

/** Pacing (before `latencyScale`): the pause before a reply, and the length of one spoken word at speed 1. */
export const VOICE_TIMING = { thinkMs: 700, wordMs: 320, gapMs: 60 } as const;

/** Loudness of the hum (0–1 of full scale): quiet, so a test machine stays quiet too. */
const HUM_LEVEL = 0.12;
const PCM16_MAX = 0x7fff;
/** Overtones of the hum and their weights: a soft, vowel-like timbre. */
const HARMONICS = [
  [1, 1],
  [2, 0.45],
  [3, 0.2],
] as const;

/**
 * One spoken word as PCM16 bytes: the voice's pitch gliding a little over the word, shaped by a smooth rise and
 * fall, then a short silence. Longer words last longer; `speed` shortens them.
 */
export function speakWord(word: string, pitch: number, speed: number, sampleRate: number = VOICE_OUTPUT.sampleRate) {
  const length = Math.max(0.5, Math.min(2, word.length / 5));
  const seconds = (VOICE_TIMING.wordMs * length) / 1000 / speed;
  const sound = Math.round(seconds * sampleRate);
  const gap = Math.round(((VOICE_TIMING.gapMs / 1000) * sampleRate) / speed);
  const samples = new Int16Array(sound + gap);
  const glide = word.length % 2 === 0 ? 1.08 : 0.94;
  let phase = 0;
  for (let index = 0; index < sound; index += 1) {
    const progress = index / sound;
    const frequency = pitch * (1 + (glide - 1) * progress);
    phase += (2 * Math.PI * frequency) / sampleRate;
    const envelope = Math.sin(Math.PI * progress) ** 1.5;
    let value = 0;
    for (const [harmonic, weight] of HARMONICS) value += Math.sin(phase * harmonic) * weight;
    samples[index] = Math.round((value / 1.65) * envelope * HUM_LEVEL * PCM16_MAX);
  }
  return new Uint8Array(samples.buffer);
}

export function createVoiceMocks() {
  const session: VoiceSession = {
    id: 'voice-session-sample',
    conversationId: MOCK_CONVERSATION_IDS.welcome,
    voiceId: VOICE_LIST.defaultVoiceId,
    speed: 1,
    output: VOICE_OUTPUT,
    startedAt: new Date(MOCK_EPOCH_MS).toISOString(),
  };
  return {
    listVoices: {
      populated: VOICE_LIST,
      empty: { voices: [], defaultVoiceId: VOICE_LIST.defaultVoiceId },
      error: apiError('unavailable', 'Voices are temporarily unavailable.', 'mock-req-list-voices', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<VoiceList>,
    startVoiceSession: {
      success: session,
      error: apiError('unavailable', 'Voice mode is temporarily unavailable.', 'mock-req-start-voice', true),
    } satisfies MockMutationVariants<VoiceSession>,
    endVoiceSession: {
      success: { id: session.id, conversationId: session.conversationId, turns: 0 },
      error: apiError('server', 'Could not end the voice conversation.', 'mock-req-end-voice', true),
    } satisfies MockMutationVariants<VoiceSessionSummary>,
    transcribeSpeech: {
      success: { kind: 'text', text: VOICE_TURN_HEARD[0] ?? '' },
      error: apiError('unavailable', 'Speech-to-text is temporarily unavailable.', 'mock-req-transcribe', true),
    } satisfies MockMutationVariants<Transcription>,
  };
}

/** What a session that is not running answers. */
export const VOICE_ERRORS = {
  sessionNotFound: apiError('not_found', 'Voice session not found.', 'mock-req-not-found-voice', false),
} as const satisfies Readonly<Record<string, ApiError>>;

/**
 * Voice in a chat (capability `media.sessionVoice`; the one chat surface's voice, PLAN §3.2 `voice`): say a turn
 * instead of typing it, and hear the reply. Outside React, as an external store the voice bar reads.
 *
 *  - `talk()` (the person's press on the microphone) opens the voice bar and records one turn through the platform's
 *    recorder (`Platform.voiceRecorder`, the same one voice messages use). A refused or missing microphone says so.
 *  - `finish()` (Send in the bar, the microphone again, or the five-minute cap) stops it, sends the recording to the
 *    engine's speech-to-text (`transcribeSpeech`) and hands the words to `send`: an ordinary message, so it steers a
 *    running reply exactly as a typed one does. Nothing heard, no speech-to-text account or a failure: the bar says
 *    which, and nothing is sent.
 *  - `cancel()` drops the recording (or the words still on their way).
 *  - Read replies aloud (`setSpeakReplies`, off by default, kept on this device across restarts: the device reads it,
 *    so the choice is the device's, beside its other device choices in storage): while the bar is open, a
 *    reply that finishes (`replyFinished`, from ./use-chat-voice.ts) is read on the device (./speech.ts). Talking
 *    again, Stop or closing the bar stops it.
 */
import { STORAGE_KEYS } from '../../../../config/storage-keys.ts';
import type { Transcription, TranscribeSpeechRequest } from '../../../api/contract/index.ts';
import { bytesToBase64 } from '../../../lib/base64.ts';
import { safeLocalStorage, type SafeStorage } from '../../../lib/storage.ts';
import type { PlatformVoiceRecorder } from '../../../platform/index.ts';
import type { SpeechOutput } from './speech.ts';

/** `off`: the voice bar is closed; `ready`: open, between turns. */
export type ChatVoicePhase = 'off' | 'ready' | 'starting' | 'listening' | 'transcribing' | 'speaking';

/** Why the last turn was not sent. */
export type ChatVoiceProblem = 'refused' | 'no-account' | 'unheard' | 'failed';

export interface ChatVoiceSnapshot {
  readonly phase: ChatVoicePhase;
  readonly problem: ChatVoiceProblem | null;
  /** When the recording started (the bar's clock), while listening. */
  readonly startedAt: number | null;
  /** Read replies aloud (off by default). */
  readonly speakReplies: boolean;
  /** Replies can be read aloud here (the device has speech synthesis). */
  readonly canSpeak: boolean;
}

export interface ChatVoiceDeps {
  readonly recorder: () => PlatformVoiceRecorder;
  readonly transcribe: (request: TranscribeSpeechRequest) => Promise<Transcription>;
  readonly speech: SpeechOutput | null;
  /** The person's language (BCP 47): a hint for the speech-to-text, and the voice that reads. */
  readonly language: string;
  readonly now?: () => number;
  /** The longest turn (default five minutes): past it the turn is sent as it is. */
  readonly maxMs?: number;
  /** Where the read-aloud choice is kept (default this device's storage). */
  readonly storage?: SafeStorage;
}

/** Shorter than this is a slip of the finger, not a turn. */
const MIN_TURN_MS = 400;
const MAX_TURN_MS = 5 * 60_000;

/**
 * Read replies aloud, as this device keeps it (raw `on` / `off`; every chat's bar shows the same choice). Anything
 * else, or storage that cannot be read, is off.
 */
const readAloudStored = (storage: SafeStorage): boolean => storage.get(STORAGE_KEYS.voiceReadAloud) === 'on';

export class ChatVoiceController {
  readonly #deps: ChatVoiceDeps;
  readonly #listeners = new Set<() => void>();
  #snapshot: ChatVoiceSnapshot;
  #recorder: PlatformVoiceRecorder | null = null;
  /** Counts turns: a cancelled turn's late answer does nothing. */
  #turn = 0;
  #cap: ReturnType<typeof setTimeout> | null = null;
  /** Where the words go: the host's current send (set on every render by the hook). */
  send: ((text: string) => void) | null = null;

  /** The host's current send (the hook hands it over after every render that changed it). */
  setSend(send: (text: string) => void): void {
    this.send = send;
  }

  constructor(deps: ChatVoiceDeps) {
    this.#deps = deps;
    this.#snapshot = {
      phase: 'off',
      problem: null,
      startedAt: null,
      speakReplies: deps.speech !== null && readAloudStored(this.#storage()),
      canSpeak: deps.speech !== null,
    };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): ChatVoiceSnapshot => this.#snapshot;

  /** The microphone's level now (0…1), while listening. */
  readonly level = (): number => (this.#snapshot.phase === 'listening' ? (this.#recorder?.level() ?? 0) : 0);

  #set(change: Partial<ChatVoiceSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...change };
    for (const listener of [...this.#listeners]) listener();
  }

  #storage(): SafeStorage {
    return this.#deps.storage ?? safeLocalStorage;
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  /** Opens the bar and starts recording a turn (call from the person's press: the browser asks for the microphone). */
  async talk(): Promise<void> {
    const { phase } = this.#snapshot;
    if (phase === 'starting' || phase === 'listening' || phase === 'transcribing') return;
    this.#deps.speech?.cancel();
    this.#turn += 1;
    const turn = this.#turn;
    const recorder = this.#deps.recorder();
    this.#recorder = recorder;
    this.#set({ phase: 'starting', problem: null, startedAt: null });
    try {
      await recorder.start();
    } catch {
      if (turn === this.#turn) this.#set({ phase: 'ready', problem: 'refused' });
      return;
    }
    if (turn !== this.#turn) {
      recorder.cancel();
      return;
    }
    this.#set({ phase: 'listening', startedAt: this.#now() });
    this.#cap = setTimeout(() => {
      void this.finish();
    }, this.#deps.maxMs ?? MAX_TURN_MS);
  }

  /** Ends the turn: its words are heard and sent. */
  async finish(): Promise<void> {
    const recorder = this.#recorder;
    if (this.#snapshot.phase !== 'listening' || recorder === null) return;
    this.#clearCap();
    const turn = this.#turn;
    this.#set({ phase: 'transcribing', startedAt: null });
    try {
      const recording = await recorder.stop();
      if (turn !== this.#turn) return;
      if (recording.durationMs < MIN_TURN_MS || recording.blob.size === 0) {
        this.#set({ phase: 'ready', problem: 'unheard' });
        return;
      }
      const audio = bytesToBase64(new Uint8Array(await recording.blob.arrayBuffer()));
      const heard = await this.#deps.transcribe({
        audio,
        mimeType: recording.mimeType,
        language: this.#deps.language,
        durationMs: Math.round(recording.durationMs),
      });
      if (turn !== this.#turn) return;
      if (heard.kind === 'no-account') {
        this.#set({ phase: 'ready', problem: 'no-account' });
        return;
      }
      const text = heard.text.trim();
      if (text === '') {
        this.#set({ phase: 'ready', problem: 'unheard' });
        return;
      }
      this.send?.(text);
      this.#set({ phase: 'ready', problem: null });
    } catch {
      if (turn === this.#turn) this.#set({ phase: 'ready', problem: 'failed' });
    } finally {
      if (this.#recorder === recorder) this.#recorder = null;
    }
  }

  /** Drops the turn being recorded or heard; the bar stays open. */
  cancel(): void {
    const { phase } = this.#snapshot;
    if (phase !== 'starting' && phase !== 'listening' && phase !== 'transcribing') return;
    this.#turn += 1;
    this.#clearCap();
    if (phase !== 'transcribing') this.#recorder?.cancel();
    this.#recorder = null;
    this.#set({ phase: 'ready', startedAt: null });
  }

  /** Closes the bar: whatever records, is heard or is read stops. */
  close(): void {
    this.cancel();
    this.#deps.speech?.cancel();
    this.#set({ phase: 'off', problem: null, startedAt: null });
  }

  dismissProblem(): void {
    if (this.#snapshot.problem !== null) this.#set({ problem: null });
  }

  setSpeakReplies(on: boolean): void {
    if (this.#deps.speech === null) return;
    // A write that fails (blocked or full storage) keeps the choice for this bar only.
    this.#storage().set(STORAGE_KEYS.voiceReadAloud, on ? 'on' : 'off');
    this.#set({ speakReplies: on });
    if (!on) this.stopSpeaking();
  }

  /** A reply finished with these words: read them when the bar is open, between turns, and reading is on. */
  replyFinished(words: string): void {
    const speech = this.#deps.speech;
    const { phase, speakReplies } = this.#snapshot;
    if (speech === null || !speakReplies || phase !== 'ready' || words.trim() === '') return;
    this.#set({ phase: 'speaking', problem: null });
    speech.speak(words, this.#deps.language, () => {
      if (this.#snapshot.phase === 'speaking') this.#set({ phase: 'ready' });
    });
  }

  stopSpeaking(): void {
    if (this.#snapshot.phase !== 'speaking') return;
    this.#deps.speech?.cancel();
    this.#set({ phase: 'ready' });
  }

  #clearCap(): void {
    if (this.#cap !== null) clearTimeout(this.#cap);
    this.#cap = null;
  }
}

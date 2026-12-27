/**
 * One voice conversation with the assistant (capability `media.voiceMode`), outside React: the microphone (the
 * platform's voice stream), the speech player (the platform's audio output), the session (src/api/contract/voice.ts)
 * and the realtime traffic, as an external store the voice view reads (useSyncExternalStore).
 *
 *  - Push-to-talk: a press opens a microphone segment (its chunks go up as `voice.audio`), the release commits it.
 *  - Hands-free: the voice activity detector (./vad.ts) opens a segment when speech starts and commits it when the
 *    user stops; Mute closes the microphone's segment and stops listening.
 *  - Barge-in: talking (a press, or speech heard hands-free) while the reply plays stops it at once (the queued
 *    speech is dropped, the rest of that turn's audio ignored) and tells the server (`voice.interrupt`).
 *  - The transcript follows `voice.transcript` (each turn replaced as it grows); speed and voice go to the server
 *    (`voice.config`), which speaks the next sentences that way (no pitch change on the client).
 * Without a speech player (no Web Audio) the replies show as text only.
 */
import type {
  ApiErrorCode,
  ApiEvent,
  Id,
  VoiceOption,
  VoiceServerState,
  VoiceSession,
  VoiceSessionSummary,
} from '../../../api/contract/index.ts';
import type { ApiClient } from '../../../api/index.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { base64ToBytes, bytesToBase64 } from '../../../lib/base64.ts';
import type { Platform, PlatformAudioOutput, PlatformVoiceStream } from '../../../platform/index.ts';
import type { VoiceActivity, VoiceTranscriptTurn } from '@cuckcode/ui';
import { createVad, type Vad } from './vad.ts';

export type VoiceTalkMode = 'push' | 'handsfree';

export interface VoiceSnapshot {
  readonly phase: 'starting' | 'ready' | 'refused' | 'failed' | 'ended';
  readonly mode: VoiceTalkMode;
  /** A microphone segment is open (the user is talking). */
  readonly talking: boolean;
  readonly muted: boolean;
  readonly server: VoiceServerState;
  readonly paused: boolean;
  readonly rate: number;
  readonly voiceId: Id | null;
  readonly voices: readonly VoiceOption[];
  readonly turns: readonly VoiceTranscriptTurn[];
  readonly errorCode: ApiErrorCode | null;
  /** Replies can be heard (a speech player exists). */
  readonly audible: boolean;
  readonly conversationId: Id | null;
}

/** How often hands-free listening reads the level. */
const VAD_INTERVAL_MS = 50;
export const VOICE_RATES = [0.75, 1, 1.25, 1.5] as const;

/** What the voice view shows for a snapshot. */
export function activityOf(snapshot: VoiceSnapshot): VoiceActivity {
  if (snapshot.phase === 'starting') return 'connecting';
  if (snapshot.phase !== 'ready') return 'idle';
  if (snapshot.talking) return 'hearing';
  if (snapshot.server === 'speaking') return snapshot.paused ? 'paused' : 'speaking';
  if (snapshot.server === 'thinking') return 'thinking';
  return snapshot.mode === 'handsfree' && snapshot.muted ? 'idle' : 'listening';
}

export interface VoiceSessionDeps {
  readonly api: ApiClient;
  readonly platform: Platform;
  /** Hands-free timer (tests pass their own). */
  readonly every?: (ms: number, tick: () => void) => () => void;
  readonly now?: () => number;
  readonly vad?: Vad;
}

const defaultEvery = (ms: number, tick: () => void): (() => void) => {
  const timer = setInterval(tick, ms);
  return () => {
    clearInterval(timer);
  };
};

export class VoiceSessionController {
  readonly #api: ApiClient;
  readonly #platform: Platform;
  /** The microphone and the speech player: made by each start, released by end. */
  #stream: PlatformVoiceStream | null = null;
  #output: PlatformAudioOutput | null = null;
  /** Counts starts and ends: a start whose run is over (an end came meanwhile) stops where it is. */
  #run = 0;
  readonly #every: (ms: number, tick: () => void) => () => void;
  readonly #now: () => number;
  readonly #vad: Vad;
  readonly #listeners = new Set<() => void>();
  #snapshot: VoiceSnapshot;
  #session: VoiceSession | null = null;
  #unsubscribe: (() => void) | null = null;
  #stopListening: (() => void) | null = null;
  #segment = -1;
  #seq = 0;
  /** Chunks go up in order: each send waits for the previous one's encoding. */
  #sending: Promise<void> = Promise.resolve();
  /** Reply turns the user talked over: their remaining audio is dropped. */
  readonly #interrupted = new Set<Id>();
  #speakingTurn: Id | null = null;

  constructor(deps: VoiceSessionDeps, mode: VoiceTalkMode = 'push') {
    this.#api = deps.api;
    this.#platform = deps.platform;
    this.#every = deps.every ?? defaultEvery;
    this.#now = deps.now ?? (() => performance.now());
    this.#vad = deps.vad ?? createVad();
    this.#snapshot = {
      phase: 'starting',
      mode,
      talking: false,
      muted: false,
      server: 'listening',
      paused: false,
      rate: 1,
      voiceId: null,
      voices: [],
      turns: [],
      errorCode: null,
      audible: deps.platform.audioOutput !== undefined,
      conversationId: null,
    };
  }

  // ── the store ─────────────────────────────────────────────────────────────────────────────────────

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): VoiceSnapshot => this.#snapshot;

  /** The loudness now, for the visuals: the microphone while the user talks, else the reply's voice. */
  readonly level = (): number => (this.#snapshot.talking ? (this.#stream?.level() ?? 0) : (this.#output?.level() ?? 0));

  #set(change: Partial<VoiceSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...change };
    for (const listener of [...this.#listeners]) listener();
  }

  // ── lifecycle ─────────────────────────────────────────────────────────────────────────────────────

  /** Asks for the microphone (call from the user's press), then starts the session. */
  async start(conversationId: Id | null): Promise<void> {
    this.#run += 1;
    const run = this.#run;
    const stream = this.#platform.voiceStream?.() ?? null;
    this.#stream = stream;
    this.#output = this.#platform.audioOutput?.() ?? null;
    this.#set({ phase: 'starting', talking: false, server: 'listening', turns: [], errorCode: null });
    if (stream === null) {
      this.#set({ phase: 'failed' });
      return;
    }
    this.#unsubscribe = this.#api.subscribe(this.#onEvent);
    try {
      await stream.open();
    } catch {
      if (run === this.#run) this.#set({ phase: 'refused' });
      return;
    }
    if (run !== this.#run) {
      stream.close();
      return;
    }
    void this.#api.listVoices().then(
      (list) => {
        this.#set({ voices: list.voices, voiceId: this.#snapshot.voiceId ?? list.defaultVoiceId });
      },
      () => undefined,
    );
    try {
      const session = await this.#api.startVoiceSession({
        ...(conversationId === null ? {} : { conversationId }),
        speed: this.#snapshot.rate,
        inputMimeType: stream.mimeType,
      });
      if (run !== this.#run) {
        void this.#api.endVoiceSession(session.id).catch(() => undefined);
        return;
      }
      this.#session = session;
      this.#set({
        phase: 'ready',
        conversationId: session.conversationId,
        voiceId: this.#snapshot.voiceId ?? session.voiceId,
      });
      if (this.#snapshot.mode === 'handsfree') this.#listen();
    } catch (error) {
      if (run === this.#run) this.#set({ phase: 'failed', errorCode: toApiErrorBody(error).code });
    }
  }

  /** Ends the conversation; answers what the server saved (null when it never started). */
  async end(): Promise<VoiceSessionSummary | null> {
    this.#run += 1;
    this.#stopListening?.();
    this.#stopListening = null;
    this.#stream?.close();
    this.#output?.close();
    this.#stream = null;
    this.#output = null;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#set({ phase: 'ended', talking: false });
    const session = this.#session;
    this.#session = null;
    if (session === null) return null;
    try {
      return await this.#api.endVoiceSession(session.id);
    } catch {
      return { id: session.id, conversationId: session.conversationId, turns: 0 };
    }
  }

  // ── talking ───────────────────────────────────────────────────────────────────────────────────────

  pressStart(): void {
    if (this.#snapshot.mode === 'push') this.#open();
  }

  pressEnd(cancelled: boolean): void {
    if (this.#snapshot.mode === 'push') void this.#close(!cancelled);
  }

  setMode(mode: VoiceTalkMode): void {
    if (mode === this.#snapshot.mode) return;
    void this.#close(true);
    this.#stopListening?.();
    this.#stopListening = null;
    this.#set({ mode, muted: false });
    if (mode === 'handsfree' && this.#session !== null) this.#listen();
  }

  setMuted(muted: boolean): void {
    this.#set({ muted });
    if (muted) void this.#close(true);
  }

  #listen(): void {
    this.#vad.reset();
    this.#stopListening = this.#every(VAD_INTERVAL_MS, () => {
      if (this.#snapshot.muted || this.#stream === null) return;
      const edge = this.#vad.next(this.#stream.level(), this.#now());
      if (edge === 'speech-start') this.#open();
      else if (edge === 'speech-end') void this.#close(true);
    });
  }

  /** Opens a microphone segment (and talks over the reply, if one plays). */
  #open(): void {
    const session = this.#session;
    if (session === null || this.#stream === null || this.#snapshot.talking) return;
    if (
      this.#snapshot.server === 'speaking' ||
      this.#snapshot.server === 'thinking' ||
      this.#output?.playing === true
    ) {
      this.#interrupt();
    }
    this.#segment += 1;
    this.#seq = 0;
    const segment = this.#segment;
    this.#set({ talking: true });
    this.#stream.startSegment((chunk) => {
      const seq = this.#seq;
      this.#seq += 1;
      this.#sending = this.#sending.then(async () => {
        const data = bytesToBase64(new Uint8Array(await chunk.arrayBuffer()));
        this.#api.sendRealtime({ type: 'voice.audio', sessionId: session.id, segment, seq, data });
      });
    });
  }

  /** Closes the open segment; `commit`: the user's turn is over, answer it. */
  async #close(commit: boolean): Promise<void> {
    const session = this.#session;
    if (session === null || this.#stream === null || !this.#snapshot.talking) return;
    this.#set({ talking: false });
    await this.#stream.endSegment();
    await this.#sending;
    if (commit) this.#api.sendRealtime({ type: 'voice.commit', sessionId: session.id, segment: this.#segment });
  }

  #interrupt(): void {
    const session = this.#session;
    if (session === null) return;
    this.#output?.flush();
    const turn = this.#speakingTurn;
    if (turn !== null) {
      this.#interrupted.add(turn);
      this.#set({
        turns: this.#snapshot.turns.map((entry) =>
          entry.id === turn ? { ...entry, streaming: false, interrupted: true } : entry,
        ),
      });
    }
    this.#api.sendRealtime({ type: 'voice.interrupt', sessionId: session.id });
  }

  // ── playback ──────────────────────────────────────────────────────────────────────────────────────

  setPaused(paused: boolean): void {
    if (paused) this.#output?.pause();
    else this.#output?.resume();
    this.#set({ paused });
  }

  setRate(rate: number): void {
    this.#set({ rate });
    this.#configure();
  }

  setVoice(voiceId: Id): void {
    this.#set({ voiceId });
    this.#configure();
  }

  #configure(): void {
    const session = this.#session;
    const { voiceId, rate } = this.#snapshot;
    if (session === null || voiceId === null) return;
    this.#api.sendRealtime({ type: 'voice.config', sessionId: session.id, voiceId, speed: rate });
  }

  // ── what the server says ──────────────────────────────────────────────────────────────────────────

  readonly #onEvent = (event: ApiEvent): void => {
    const session = this.#session;
    if (session === null) return;
    switch (event.type) {
      case 'voice.state':
        if (event.sessionId !== session.id) return;
        if (event.state !== 'speaking') this.#speakingTurn = null;
        this.#set({ server: event.state });
        return;
      case 'voice.transcript': {
        if (event.sessionId !== session.id) return;
        if (event.speaker === 'assistant') this.#speakingTurn = event.final ? null : event.turnId;
        const interrupted = this.#interrupted.has(event.turnId);
        const turn: VoiceTranscriptTurn = {
          id: event.turnId,
          speaker: event.speaker,
          text: event.text,
          streaming: !event.final && !interrupted,
          ...(interrupted ? { interrupted: true } : {}),
        };
        const known = this.#snapshot.turns.some((entry) => entry.id === event.turnId);
        this.#set({
          turns: known
            ? this.#snapshot.turns.map((entry) => (entry.id === event.turnId ? turn : entry))
            : [...this.#snapshot.turns, turn],
        });
        return;
      }
      case 'voice.audio':
        if (event.sessionId !== session.id || this.#interrupted.has(event.turnId)) return;
        this.#speakingTurn = event.turnId;
        this.#output?.enqueue(base64ToBytes(event.data).buffer, session.output.sampleRate);
        return;
      case 'voice.error':
        if (event.sessionId !== session.id) return;
        this.#set({ errorCode: event.error.code });
        return;
      default:
        return;
    }
  };
}

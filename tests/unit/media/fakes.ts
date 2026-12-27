/**
 * Fake platform media for jsdom tests (no MediaRecorder, Web Audio or WebRTC there): a voice stream whose chunks the
 * test pushes, a speech player that records what it was given, and capture devices that hand out track-like
 * objects. Each records its calls.
 */
import { vi } from 'vitest';
import type {
  MediaLevelMeter,
  PlatformAudioOutput,
  PlatformMedia,
  PlatformVoiceStream,
} from '../../../src/platform/index.ts';

export interface FakeVoiceStream extends PlatformVoiceStream {
  /** Pushes a chunk into the open segment (none open: dropped). */
  emit(chunk?: Blob): void;
  readonly segments: number;
  /** What `level()` answers. */
  loudness: number;
  refuse: boolean;
  readonly closed: boolean;
}

export function fakeVoiceStream(): FakeVoiceStream {
  let onChunk: ((chunk: Blob) => void) | null = null;
  let segments = 0;
  let closed = false;
  const stream = {
    mimeType: 'audio/webm;codecs=opus',
    loudness: 0,
    refuse: false,
    open: vi.fn(() => (stream.refuse ? Promise.reject(new Error('denied')) : Promise.resolve())),
    startSegment: vi.fn((listener: (chunk: Blob) => void) => {
      onChunk = listener;
      segments += 1;
    }),
    endSegment: vi.fn(() => {
      onChunk = null;
      return Promise.resolve();
    }),
    level: () => stream.loudness,
    close: vi.fn(() => {
      closed = true;
      onChunk = null;
    }),
    emit(chunk: Blob = new Blob([new Uint8Array([1, 2, 3])])) {
      onChunk?.(chunk);
    },
    get segments() {
      return segments;
    },
    get closed() {
      return closed;
    },
  };
  return stream;
}

export interface FakeAudioOutput extends PlatformAudioOutput {
  readonly chunks: number;
  readonly flushes: number;
  /** Whether it is paused now. */
  readonly held: boolean;
}

export function fakeAudioOutput(): FakeAudioOutput {
  let chunks = 0;
  let flushes = 0;
  let held = false;
  return {
    enqueue: vi.fn(() => {
      chunks += 1;
    }),
    pause: () => {
      held = true;
    },
    resume: () => {
      held = false;
    },
    flush: vi.fn(() => {
      flushes += 1;
    }),
    level: () => 0,
    playing: false,
    onIdle: () => () => undefined,
    close: vi.fn(),
    get chunks() {
      return chunks;
    },
    get flushes() {
      return flushes;
    },
    get held() {
      return held;
    },
  };
}

/** A track-like object: enough for the controller (enabled, stop, ended listeners). */
export function fakeTrack(kind: 'audio' | 'video'): MediaStreamTrack {
  const listeners = new Set<() => void>();
  return {
    kind,
    enabled: true,
    stop: vi.fn(),
    addEventListener: (_type: string, listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: () => undefined,
  } as unknown as MediaStreamTrack;
}

export function fakeStream(video: boolean): MediaStream {
  const tracks = [fakeTrack('audio'), ...(video ? [fakeTrack('video')] : [])];
  return {
    id: `stream-${String(Math.random())}`,
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((track) => track.kind === 'audio'),
    getVideoTracks: () => tracks.filter((track) => track.kind === 'video'),
  } as unknown as MediaStream;
}

const SILENT: MediaLevelMeter = { level: () => 0, close: () => undefined };

export interface FakeMedia extends PlatformMedia {
  refuse: boolean;
  readonly getUserMedia: ReturnType<typeof vi.fn<PlatformMedia['getUserMedia']>>;
}

export function fakeMedia(): FakeMedia {
  const media: FakeMedia = {
    refuse: false,
    getUserMedia: vi.fn<PlatformMedia['getUserMedia']>((request) =>
      media.refuse ? Promise.reject(new Error('denied')) : Promise.resolve(fakeStream(request.video)),
    ),
    getDisplayMedia: () => Promise.resolve(fakeStream(true)),
    createPeerConnection: () => {
      throw new Error('no WebRTC in jsdom');
    },
    meter: () => SILENT,
  };
  return media;
}

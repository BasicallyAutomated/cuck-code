/**
 * Voice recording in a browser (messenger voice messages): `getUserMedia` for the microphone, `MediaRecorder` for
 * the encoding, an AnalyserNode for the live level. The browser asks for the microphone the first time `start()`
 * runs (always from the user's press on Record); a refusal, a missing microphone or an insecure origin rejects
 * `start()`, and the recorder says so. The web build's Permissions-Policy allows the microphone for the app's own
 * origin only while something records (config/csp.ts › USES_MICROPHONE).
 *
 * Voice mode streams from the microphone the same way (`createWebVoiceStream`): a recorder per segment with a
 * timeslice, so each chunk goes up as it is recorded.
 *
 * Absent (`createWebVoiceRecorder` answers undefined) where the engine has neither API (jsdom, old engines).
 */
import { createStreamMeter } from './web-audio.ts';
import type { MediaLevelMeter, PlatformVoiceRecorder, PlatformVoiceStream, VoiceRecordingResult } from './types.ts';

/** Containers in order of preference (the first one the engine records in wins). */
const MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'] as const;

type MediaRecorderCtor = typeof MediaRecorder;

/** What a recording is called when the engine does not say. */
const DEFAULT_TYPE = 'audio/webm';

function liveRecorder(): MediaRecorderCtor | undefined {
  if (typeof window === 'undefined' || !window.isSecureContext) return undefined;
  const ctor = (window as { readonly MediaRecorder?: MediaRecorderCtor }).MediaRecorder;
  const media = (navigator as { readonly mediaDevices?: Partial<MediaDevices> }).mediaDevices;
  return ctor !== undefined && typeof media?.getUserMedia === 'function' ? ctor : undefined;
}

/** The essence of a container type (`audio/webm;codecs=opus` → `audio/webm`): what the upload declares. */
const essence = (mimeType: string): string => mimeType.split(';', 1)[0]?.trim() ?? mimeType;

/** A recorder factory, or undefined where the platform cannot record. */
export function createWebVoiceRecorder(Recorder = liveRecorder()): (() => PlatformVoiceRecorder) | undefined {
  if (Recorder === undefined) return undefined;
  const mimeType = MIME_TYPES.find((type) => Recorder.isTypeSupported(type));
  return () => {
    let stream: MediaStream | null = null;
    let recorder: MediaRecorder | null = null;
    let context: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let samples: Uint8Array<ArrayBuffer> | null = null;
    let chunks: Blob[] = [];
    let startedAt = 0;

    const release = (): void => {
      for (const track of stream?.getTracks() ?? []) track.stop();
      void context?.close().catch(() => undefined);
      stream = null;
      recorder = null;
      context = null;
      analyser = null;
      samples = null;
    };

    return {
      async start() {
        const media = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream = media;
        recorder = new Recorder(media, mimeType === undefined ? undefined : { mimeType });
        chunks = [];
        recorder.addEventListener('dataavailable', (event) => {
          if (event.data.size > 0) chunks.push(event.data);
        });
        try {
          context = new AudioContext();
          analyser = context.createAnalyser();
          analyser.fftSize = 256;
          context.createMediaStreamSource(media).connect(analyser);
          samples = new Uint8Array(analyser.fftSize);
        } catch {
          // No level meter (it is a nicety): recording still works.
          analyser = null;
        }
        recorder.start();
        startedAt = performance.now();
      },
      stop() {
        const active = recorder;
        if (active === null) return Promise.reject(new Error('not recording'));
        return new Promise<VoiceRecordingResult>((resolve) => {
          active.addEventListener(
            'stop',
            () => {
              const type = essence(active.mimeType === '' ? (mimeType ?? DEFAULT_TYPE) : active.mimeType);
              const blob = new Blob(chunks, { type });
              const durationMs = performance.now() - startedAt;
              release();
              resolve({ blob, mimeType: type, durationMs });
            },
            { once: true },
          );
          active.stop();
        });
      },
      cancel() {
        if (recorder?.state === 'recording') recorder.stop();
        chunks = [];
        release();
      },
      level() {
        if (analyser === null || samples === null) return 0;
        analyser.getByteTimeDomainData(samples);
        let peak = 0;
        for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128));
        return Math.min(1, peak / 64);
      },
    };
  };
}

/** Chunk length of a voice-mode segment: short enough to stream, long enough to keep frames few. */
const STREAM_TIMESLICE_MS = 250;

/**
 * A live microphone for voice mode (PlatformVoiceStream): `getUserMedia` once, then a fresh MediaRecorder per segment
 * (each a complete stream from its own header) with a timeslice, and an analyser for the level. Undefined where the
 * platform cannot record.
 */
export function createWebVoiceStream(
  Recorder = liveRecorder(),
  meterOf: (stream: MediaStream) => MediaLevelMeter = createStreamMeter,
): (() => PlatformVoiceStream) | undefined {
  if (Recorder === undefined) return undefined;
  const mimeType = MIME_TYPES.find((type) => Recorder.isTypeSupported(type)) ?? DEFAULT_TYPE;
  return () => {
    let stream: MediaStream | null = null;
    let meter: MediaLevelMeter | null = null;
    let recorder: MediaRecorder | null = null;

    const stopSegment = (): Promise<void> => {
      const active = recorder;
      recorder = null;
      if (active === null || active.state === 'inactive') return Promise.resolve();
      return new Promise<void>((resolve) => {
        active.addEventListener(
          'stop',
          () => {
            resolve();
          },
          { once: true },
        );
        active.stop();
      });
    };

    return {
      mimeType,
      async open() {
        if (stream !== null) return;
        const media = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream = media;
        meter = meterOf(media);
      },
      startSegment(onChunk) {
        if (stream === null || recorder !== null) return;
        const next = new Recorder(stream, { mimeType });
        next.addEventListener('dataavailable', (event) => {
          if (event.data.size > 0) onChunk(event.data);
        });
        recorder = next;
        next.start(STREAM_TIMESLICE_MS);
      },
      endSegment: stopSegment,
      level: () => meter?.level() ?? 0,
      close() {
        void stopSegment();
        meter?.close();
        for (const track of stream?.getTracks() ?? []) track.stop();
        meter = null;
        stream = null;
      },
    };
  };
}

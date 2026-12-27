/**
 * Web Audio in a browser: a level meter over a live stream (voice mode's visual and voice activity detector, a call's
 * speaking indicator) and the speech player voice mode plays the assistant's replies through (PCM16 chunks queued
 * back to back on one AudioContext, so they join without gaps).
 *
 * Absent (`undefined`) where the engine has no AudioContext (jsdom, old engines): voice mode then shows the words
 * only, and a meter reads 0.
 */
import type { MediaLevelMeter, PlatformAudioOutput } from './types.ts';

type AudioContextCtor = typeof AudioContext;

function liveAudioContext(): AudioContextCtor | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as { readonly AudioContext?: AudioContextCtor }).AudioContext;
}

/** Peak of a time-domain buffer around its midpoint (128), scaled so normal speech reaches about 1. */
function peakOf(samples: Uint8Array<ArrayBuffer>): number {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128));
  return Math.min(1, peak / 64);
}

/** A meter on an analyser: reads the newest time-domain samples on every call. */
function analyserLevel(analyser: AnalyserNode): () => number {
  const samples = new Uint8Array(analyser.fftSize);
  return () => {
    analyser.getByteTimeDomainData(samples);
    return peakOf(samples);
  };
}

const SILENT_METER: MediaLevelMeter = { level: () => 0, close: () => undefined };

/** A level meter over the stream's audio; one that always reads 0 without Web Audio or an audio track. */
export function createStreamMeter(stream: MediaStream, Context = liveAudioContext()): MediaLevelMeter {
  if (Context === undefined || stream.getAudioTracks().length === 0) return SILENT_METER;
  try {
    const context = new Context();
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    context.createMediaStreamSource(stream).connect(analyser);
    const level = analyserLevel(analyser);
    return {
      level,
      close: () => {
        void context.close().catch(() => undefined);
      },
    };
  } catch {
    // No meter (it is a nicety): the call or the recording still works.
    return SILENT_METER;
  }
}

/** Bytes per PCM16 sample. */
const PCM16_BYTES = 2;
const PCM16_SCALE = 0x8000;

/** Mono little-endian PCM16 bytes as float samples (-1…1). */
export function pcm16ToFloat(bytes: ArrayBuffer): Float32Array<ArrayBuffer> {
  const view = new DataView(bytes);
  const out = new Float32Array(Math.floor(bytes.byteLength / PCM16_BYTES));
  for (let index = 0; index < out.length; index += 1) {
    out[index] = view.getInt16(index * PCM16_BYTES, true) / PCM16_SCALE;
  }
  return out;
}

/** The speech player, or undefined without Web Audio. */
export function createWebAudioOutput(Context = liveAudioContext()): (() => PlatformAudioOutput) | undefined {
  if (Context === undefined) return undefined;
  return () => {
    const context = new Context();
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    analyser.connect(context.destination);
    const level = analyserLevel(analyser);
    const sources = new Set<AudioBufferSourceNode>();
    const idle = new Set<() => void>();
    /** When the queue's last buffer ends, on the context's clock. */
    let tail = 0;
    let paused = false;

    const settle = (): void => {
      if (sources.size > 0) return;
      for (const listener of idle) listener();
    };

    return {
      enqueue(samples, sampleRate) {
        const floats = pcm16ToFloat(samples);
        if (floats.length === 0) return;
        const buffer = context.createBuffer(1, floats.length, sampleRate);
        buffer.copyToChannel(floats, 0);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(analyser);
        const startAt = Math.max(tail, context.currentTime);
        tail = startAt + buffer.duration;
        sources.add(source);
        source.addEventListener('ended', () => {
          sources.delete(source);
          settle();
        });
        source.start(startAt);
      },
      pause() {
        paused = true;
        void context.suspend().catch(() => undefined);
      },
      resume() {
        paused = false;
        void context.resume().catch(() => undefined);
      },
      flush() {
        for (const source of sources) {
          try {
            source.stop();
          } catch {
            // Already stopped.
          }
        }
        sources.clear();
        tail = 0;
        if (paused) {
          paused = false;
          void context.resume().catch(() => undefined);
        }
        settle();
      },
      level: () => (paused ? 0 : level()),
      get playing() {
        return sources.size > 0;
      },
      onIdle(listener) {
        idle.add(listener);
        return () => {
          idle.delete(listener);
        };
      },
      close() {
        sources.clear();
        idle.clear();
        void context.close().catch(() => undefined);
      },
    };
  };
}

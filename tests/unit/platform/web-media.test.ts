/**
 * The web platform's media pieces over fakes: the voice stream records a fresh segment per press with a timeslice
 * and releases the microphone; PCM16 decodes to floats; the speech player queues buffers back to back and flushes;
 * capture and peer connections are absent without the APIs.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWebAudioOutput, pcm16ToFloat } from '../../../src/platform/web-audio.ts';
import { createWebMedia } from '../../../src/platform/web-media.ts';
import { createWebVoiceStream } from '../../../src/platform/web-voice.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

class FakeRecorder extends EventTarget {
  static isTypeSupported = (type: string) => type === 'audio/webm;codecs=opus';
  static started: number[] = [];
  state: 'inactive' | 'recording' = 'inactive';
  start(timeslice?: number) {
    this.state = 'recording';
    FakeRecorder.started.push(timeslice ?? 0);
    const data = new Event('dataavailable') as Event & { data: Blob };
    data.data = new Blob(['chunk']);
    this.dispatchEvent(data);
  }
  stop() {
    this.state = 'inactive';
    this.dispatchEvent(new Event('stop'));
  }
}

describe('web media', () => {
  it('a voice stream opens the microphone once and records a segment per press, in chunks', async () => {
    const track = { stop: vi.fn() };
    const getUserMedia = vi.fn(() => Promise.resolve({ getTracks: () => [track] } as unknown as MediaStream));
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    const factory = createWebVoiceStream(FakeRecorder as unknown as typeof MediaRecorder, () => ({
      level: () => 0.5,
      close: () => undefined,
    }));
    const stream = factory?.();
    if (!stream) throw new Error('no stream');
    expect(stream.mimeType).toBe('audio/webm;codecs=opus');
    await stream.open();
    await stream.open();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    const chunks: Blob[] = [];
    stream.startSegment((chunk) => chunks.push(chunk));
    expect(FakeRecorder.started.at(-1)).toBeGreaterThan(0);
    expect(chunks).toHaveLength(1);
    await stream.endSegment();
    stream.startSegment((chunk) => chunks.push(chunk));
    expect(chunks).toHaveLength(2);
    expect(stream.level()).toBe(0.5);
    stream.close();
    expect(track.stop).toHaveBeenCalled();
    expect(createWebVoiceStream(undefined)).toBeUndefined();
  });

  it('decodes PCM16 and queues speech back to back; a flush drops it all', () => {
    expect([...pcm16ToFloat(new Int16Array([0, 16_384, -32_768]).buffer)]).toEqual([0, 0.5, -1]);
    const started: number[] = [];
    const stopped = vi.fn();
    class FakeContext {
      currentTime = 1;
      createAnalyser() {
        return { fftSize: 0, connect: vi.fn(), getByteTimeDomainData: (buffer: Uint8Array) => buffer.fill(128) };
      }
      get destination() {
        return {};
      }
      createBuffer(_channels: number, length: number, rate: number) {
        return { duration: length / rate, copyToChannel: vi.fn() };
      }
      createBufferSource() {
        return {
          buffer: null,
          connect: vi.fn(),
          addEventListener: vi.fn(),
          start: (at: number) => started.push(at),
          stop: stopped,
        };
      }
      suspend = () => Promise.resolve();
      resume = () => Promise.resolve();
      close = () => Promise.resolve();
    }
    const output = createWebAudioOutput(FakeContext as unknown as typeof AudioContext)?.();
    if (!output) throw new Error('no output');
    output.enqueue(new Int16Array(16_000).buffer, 16_000);
    output.enqueue(new Int16Array(8_000).buffer, 16_000);
    expect(started).toEqual([1, 2]);
    expect(output.playing).toBe(true);
    expect(output.level()).toBe(0);
    output.flush();
    expect(stopped).toHaveBeenCalledTimes(2);
    expect(output.playing).toBe(false);
    expect(createWebAudioOutput(undefined)).toBeUndefined();
  });

  it('capture and peer connections are absent without the APIs', () => {
    expect(createWebMedia(undefined)).toBeUndefined();
    const media = createWebMedia({
      devices: { getUserMedia: () => Promise.resolve({} as MediaStream) },
      Peer: function Peer() {
        return {};
      } as unknown as typeof RTCPeerConnection,
    });
    expect(media?.getDisplayMedia).toBeUndefined();
    expect(media?.createPeerConnection({})).toBeDefined();
  });
});

/**
 * The web voice recorder (src/platform/web-voice.ts) over a fake MediaRecorder and getUserMedia: absent without the
 * APIs; asks for the microphone on start (a refusal rejects); stop hands back the recording typed by its container
 * essence; cancel drops it and releases the microphone.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWebVoiceRecorder } from '../../../src/platform/web-voice.ts';

class FakeRecorder extends EventTarget {
  static isTypeSupported = (type: string) => type === 'audio/webm;codecs=opus';
  mimeType: string;
  state: 'inactive' | 'recording' = 'inactive';
  constructor(_stream: MediaStream, options?: { mimeType?: string }) {
    super();
    this.mimeType = options?.mimeType ?? '';
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    const data = new Event('dataavailable') as Event & { data: Blob };
    data.data = new Blob(['voice'], { type: this.mimeType });
    this.dispatchEvent(data);
    this.dispatchEvent(new Event('stop'));
  }
}

const track = { stop: vi.fn() };
const stream = { getTracks: () => [track] } as unknown as MediaStream;

afterEach(() => {
  vi.unstubAllGlobals();
  track.stop.mockClear();
});

describe('web voice recorder', () => {
  it('is absent where the engine cannot record', () => {
    expect(createWebVoiceRecorder(undefined)).toBeUndefined();
  });

  it('records, then hands back the recording and releases the microphone', async () => {
    const getUserMedia = vi.fn(() => Promise.resolve(stream));
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    const factory = createWebVoiceRecorder(FakeRecorder as unknown as typeof MediaRecorder);
    const recorder = factory?.();
    if (!recorder) throw new Error('no recorder');
    await recorder.start();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(recorder.level()).toBe(0);
    const recording = await recorder.stop();
    expect(recording.mimeType).toBe('audio/webm');
    expect(recording.blob.size).toBe(5);
    expect(track.stop).toHaveBeenCalled();
  });

  it('a refused microphone rejects start; cancel drops a recording', async () => {
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: () => Promise.reject(new DOMException('denied', 'NotAllowedError')) },
    });
    const factory = createWebVoiceRecorder(FakeRecorder as unknown as typeof MediaRecorder);
    await expect(factory?.().start()).rejects.toThrow('denied');
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => Promise.resolve(stream) } });
    const recorder = factory?.();
    await recorder?.start();
    recorder?.cancel();
    expect(track.stop).toHaveBeenCalled();
    await expect(recorder?.stop()).rejects.toThrow();
  });
});

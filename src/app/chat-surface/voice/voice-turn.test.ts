/**
 * A chat's voice turn, outside React: a recording's words are sent as one message; nothing is sent when the
 * microphone is refused, nothing was heard or no account can hear it; a reply is read aloud only when the person
 * turned that on (off by default) and the bar is open; talking again stops the reading.
 */
import { describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../../config/storage-keys.ts';
import type { Transcription } from '../../../api/contract/index.ts';
import { createSafeStorage, type SafeStorage } from '../../../lib/storage.ts';
import type { PlatformVoiceRecorder } from '../../../platform/index.ts';
import type { SpeechOutput } from './speech.ts';
import { ChatVoiceController, type ChatVoiceDeps } from './voice-turn.ts';

function fakeRecorder(options: { refuse?: boolean; durationMs?: number } = {}): PlatformVoiceRecorder {
  return {
    start: () => (options.refuse === true ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve()),
    stop: () =>
      Promise.resolve({
        blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/webm' }),
        mimeType: 'audio/webm',
        durationMs: options.durationMs ?? 2_000,
      }),
    cancel: vi.fn(),
    level: () => 0.5,
  };
}

function fakeSpeech(): SpeechOutput & { said: string[]; end: () => void } {
  let ending: (() => void) | null = null;
  const said: string[] = [];
  return {
    said,
    speak: (text, _lang, onEnd) => {
      said.push(text);
      ending = onEnd;
    },
    cancel: vi.fn(() => {
      const end = ending;
      ending = null;
      end?.();
    }),
    end: () => ending?.(),
  };
}

/** A device's storage that lives as long as the test (a fresh one per controller unless shared). */
function memoryStorage(): SafeStorage {
  const items = new Map<string, string>();
  return createSafeStorage(() => ({
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  }));
}

function setup(
  overrides: Partial<ChatVoiceDeps> = {},
  heard: Transcription = { kind: 'text', text: ' Run the tests ' },
) {
  const transcribe = vi.fn(() => Promise.resolve(heard));
  const sent: string[] = [];
  const voice = new ChatVoiceController({
    recorder: () => fakeRecorder(),
    transcribe,
    speech: fakeSpeech(),
    language: 'en-GB',
    storage: memoryStorage(),
    ...overrides,
  });
  voice.send = (text) => {
    sent.push(text);
  };
  return { voice, transcribe, sent };
}

describe('a voice turn', () => {
  it('sends the words heard as one message, with the recording, its length (the ledger prices it per minute) and the language', async () => {
    const { voice, transcribe, sent } = setup();
    expect(voice.getSnapshot().phase).toBe('off');
    await voice.talk();
    expect(voice.getSnapshot().phase).toBe('listening');
    await voice.finish();
    expect(transcribe).toHaveBeenCalledWith({
      audio: 'AQIDBA==',
      mimeType: 'audio/webm',
      language: 'en-GB',
      durationMs: 2_000,
    });
    expect(sent).toEqual(['Run the tests']);
    expect(voice.getSnapshot()).toMatchObject({ phase: 'ready', problem: null });
  });

  it('a refused microphone says so and sends nothing', async () => {
    const { voice, transcribe, sent } = setup({ recorder: () => fakeRecorder({ refuse: true }) });
    await voice.talk();
    expect(voice.getSnapshot()).toMatchObject({ phase: 'ready', problem: 'refused' });
    expect(transcribe).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it('no speech-to-text account, or nothing heard, sends nothing and says why', async () => {
    const none = setup({}, { kind: 'no-account' });
    await none.voice.talk();
    await none.voice.finish();
    expect(none.voice.getSnapshot().problem).toBe('no-account');
    expect(none.sent).toEqual([]);

    const silent = setup({}, { kind: 'text', text: '  ' });
    await silent.voice.talk();
    await silent.voice.finish();
    expect(silent.voice.getSnapshot().problem).toBe('unheard');
    expect(silent.sent).toEqual([]);

    const slip = setup({ recorder: () => fakeRecorder({ durationMs: 100 }) });
    await slip.voice.talk();
    await slip.voice.finish();
    expect(slip.voice.getSnapshot().problem).toBe('unheard');
    expect(slip.transcribe).not.toHaveBeenCalled();
  });

  it('a failed transcription says so; Cancel drops the turn and its late words', async () => {
    const failing = setup({ transcribe: () => Promise.reject(new Error('503')) });
    await failing.voice.talk();
    await failing.voice.finish();
    expect(failing.voice.getSnapshot().problem).toBe('failed');
    expect(failing.sent).toEqual([]);

    const pending: { answer?: (value: Transcription) => void } = {};
    const slow = setup({
      transcribe: () =>
        new Promise<Transcription>((resolve) => {
          pending.answer = resolve;
        }),
    });
    await slow.voice.talk();
    const finishing = slow.voice.finish();
    expect(slow.voice.getSnapshot().phase).toBe('transcribing');
    await vi.waitFor(() => {
      expect(pending.answer).toBeDefined();
    });
    slow.voice.cancel();
    pending.answer?.({ kind: 'text', text: 'too late' });
    await finishing;
    expect(slow.sent).toEqual([]);
    expect(slow.voice.getSnapshot().phase).toBe('ready');
  });
});

describe('reading replies aloud', () => {
  it('is off by default: a finished reply is not read', async () => {
    const speech = fakeSpeech();
    const { voice } = setup({ speech });
    await voice.talk();
    await voice.finish();
    expect(voice.getSnapshot().speakReplies).toBe(false);
    voice.replyFinished('All 12 tests pass.');
    expect(speech.said).toEqual([]);
  });

  it('when on, reads the reply while the bar is open; talking again stops it; closing the bar stops it', async () => {
    const speech = fakeSpeech();
    const { voice } = setup({ speech });
    voice.setSpeakReplies(true);
    voice.replyFinished('Not open yet.');
    expect(speech.said).toEqual([]);
    await voice.talk();
    await voice.finish();
    voice.replyFinished('All 12 tests pass.');
    expect(speech.said).toEqual(['All 12 tests pass.']);
    expect(voice.getSnapshot().phase).toBe('speaking');
    await voice.talk();
    expect(speech.cancel).toHaveBeenCalled();
    expect(voice.getSnapshot().phase).toBe('listening');
    voice.close();
    expect(voice.getSnapshot().phase).toBe('off');
    voice.setSpeakReplies(false);
  });

  it('the choice is kept across restarts: a controller on a device that chose it starts with it on', () => {
    const storage = memoryStorage();
    const first = setup({ storage }).voice;
    first.setSpeakReplies(true);
    expect(storage.get(STORAGE_KEYS.voiceReadAloud)).toBe('on');
    // A restart: a new app run reads the device's choice back.
    expect(setup({ storage }).voice.getSnapshot().speakReplies).toBe(true);
    first.setSpeakReplies(false);
    expect(storage.get(STORAGE_KEYS.voiceReadAloud)).toBe('off');
    expect(setup({ storage }).voice.getSnapshot().speakReplies).toBe(false);
  });

  it('a stored value it cannot read, or storage that refuses, is off', () => {
    const storage = memoryStorage();
    storage.set(STORAGE_KEYS.voiceReadAloud, 'yes please');
    expect(setup({ storage }).voice.getSnapshot().speakReplies).toBe(false);
    const refusing = createSafeStorage(() => {
      throw new Error('SecurityError');
    });
    const { voice } = setup({ storage: refusing });
    voice.setSpeakReplies(true);
    expect(voice.getSnapshot().speakReplies).toBe(true);
  });

  it('a device without speech synthesis never offers it', () => {
    const { voice } = setup({ speech: null });
    voice.setSpeakReplies(true);
    expect(voice.getSnapshot()).toMatchObject({ canSpeak: false, speakReplies: false });
  });
});

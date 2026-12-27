/**
 * Voice mode's session controller against the in-process MockBackend (its voice simulation) with a fake microphone
 * and speech player: push-to-talk turns, the streamed transcript and speech, barge-in, hands-free detection, the
 * playback settings going to the server, a refused microphone, and what ending saves.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import type { RealtimeAction } from '../../../src/api/contract/index.ts';
import { activityOf, VoiceSessionController } from '../../../src/features/chat/voice/voice-session.ts';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { DEFAULT_SCENARIO } from '../../../src/mocks/scenario.ts';
import { VOICE_HEARD, VOICE_REPLIES } from '../../../src/mocks/voice.mock.ts';
import { createFakePlatform } from '../shell/harness.tsx';
import { fakeAudioOutput, fakeVoiceStream } from './fakes.ts';

const handles: ApiClientHandle[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
});

interface SetupOptions {
  readonly every?: (ms: number, tick: () => void) => () => void;
  readonly now?: () => number;
  /** The mock's pacing (0: at once). */
  readonly latencyScale?: number;
}

function setup({ latencyScale = 0, ...options }: SetupOptions = {}) {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    latencyScale,
    deltaSink: () => undefined,
  });
  handles.push(handle);
  const stream = fakeVoiceStream();
  const output = fakeAudioOutput();
  const platform = createFakePlatform({ voiceStream: () => stream, audioOutput: () => output });
  const sent: RealtimeAction[] = [];
  const send = handle.client.sendRealtime.bind(handle.client);
  const api = {
    ...handle.client,
    sendRealtime: (action: RealtimeAction) => {
      sent.push(action);
      send(action);
    },
  };
  const controller = new VoiceSessionController({ api, platform, ...options });
  return { controller, stream, output, sent };
}

async function ready(controller: VoiceSessionController): Promise<void> {
  await controller.start(MOCK_CONVERSATION_IDS.welcome);
  await vi.waitFor(() => {
    expect(controller.getSnapshot().phase).toBe('ready');
  });
}

describe('voice mode session', () => {
  it('push to talk: the chunks go up, the turn is heard, the reply streams and is spoken, then saved', async () => {
    const { controller, stream, output, sent } = setup();
    await ready(controller);
    expect(activityOf(controller.getSnapshot())).toBe('listening');
    controller.pressStart();
    expect(controller.getSnapshot().talking).toBe(true);
    expect(activityOf(controller.getSnapshot())).toBe('hearing');
    stream.emit();
    stream.emit();
    controller.pressEnd(false);
    await vi.waitFor(() => {
      const turns = controller.getSnapshot().turns;
      expect(turns.map((turn) => turn.speaker)).toEqual(['user', 'assistant']);
      expect(turns[1]?.streaming).toBe(false);
    });
    const [user, reply] = controller.getSnapshot().turns;
    expect(user?.text).toBe(VOICE_HEARD[0]);
    expect(reply?.text).toBe(VOICE_REPLIES[0]);
    expect(output.chunks).toBeGreaterThan(0);
    expect(sent.filter((action) => action.type === 'voice.audio')).toHaveLength(2);
    expect(sent.at(-1)?.type).toBe('voice.commit');
    const summary = await controller.end();
    expect(summary?.turns).toBe(2);
    expect(stream.closed).toBe(true);
  });

  it('talking over the reply stops it at once (barge-in) and tells the server', async () => {
    // Paced (a twentieth of real time), so the reply is still being spoken when the user talks.
    const { controller, stream, output, sent } = setup({ latencyScale: 0.05 });
    await ready(controller);
    controller.pressStart();
    stream.emit();
    controller.pressEnd(false);
    await vi.waitFor(() => {
      expect(controller.getSnapshot().server).toBe('speaking');
    });
    controller.pressStart();
    expect(output.flushes).toBe(1);
    expect(sent.some((action) => action.type === 'voice.interrupt')).toBe(true);
    await vi.waitFor(() => {
      expect(controller.getSnapshot().turns.find((turn) => turn.speaker === 'assistant')?.interrupted).toBe(true);
    });
    controller.pressEnd(true);
    await controller.end();
  });

  it('hands-free: speech opens a segment, silence commits it; muted, nothing is heard', async () => {
    let tick: () => void = () => undefined;
    let now = 0;
    const { controller, stream, sent } = setup({
      every: (_ms, next) => {
        tick = next;
        return () => undefined;
      },
      now: () => now,
    });
    controller.setMode('handsfree');
    await ready(controller);
    stream.loudness = 0.6;
    for (now = 0; now <= 400; now += 50) tick();
    expect(controller.getSnapshot().talking).toBe(true);
    stream.emit();
    stream.loudness = 0;
    for (; now <= 2_000; now += 50) tick();
    await vi.waitFor(() => {
      expect(sent.some((action) => action.type === 'voice.commit')).toBe(true);
    });
    controller.setMuted(true);
    stream.loudness = 0.6;
    const segments = stream.segments;
    for (; now <= 3_000; now += 50) tick();
    expect(stream.segments).toBe(segments);
    expect(activityOf(controller.getSnapshot())).not.toBe('hearing');
    await controller.end();
  });

  it('pause, speed and voice: the player pauses, the server hears the rest', async () => {
    const { controller, output, sent } = setup();
    await ready(controller);
    controller.setPaused(true);
    expect(output.held).toBe(true);
    controller.setRate(1.25);
    await vi.waitFor(() => {
      expect(controller.getSnapshot().voices.length).toBeGreaterThan(0);
    });
    controller.setVoice('voice-harbour');
    const configs = sent.filter((action) => action.type === 'voice.config');
    expect(configs.at(-1)).toMatchObject({ voiceId: 'voice-harbour', speed: 1.25 });
    controller.setPaused(false);
    expect(output.held).toBe(false);
    await controller.end();
  });

  it('a refused microphone says so; without a voice stream it fails; ending before starting saves nothing', async () => {
    const { controller, stream } = setup();
    stream.refuse = true;
    await controller.start(null);
    expect(controller.getSnapshot().phase).toBe('refused');
    expect(await controller.end()).toBeNull();

    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      latencyScale: 0,
      deltaSink: () => undefined,
    });
    handles.push(handle);
    const silent = new VoiceSessionController({ api: handle.client, platform: createFakePlatform() });
    await silent.start(null);
    expect(silent.getSnapshot().phase).toBe('failed');
    expect(silent.getSnapshot().audible).toBe(false);
  });
});

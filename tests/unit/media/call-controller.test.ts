/**
 * The call controller against the in-process MockBackend (its call simulation) with fake capture devices and the
 * loopback transport: an outgoing call answered, mute and camera, screen sharing, leaving with the call log
 * written; an incoming call answered or declined; a refused camera; a second call while busy.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiFacade, type ApiFacade } from '../../../src/api/facade.ts';
import { createInProcessTransport } from '../../../src/api/in-process.ts';
import type { Message } from '../../../src/api/contract/index.ts';
import { CallController } from '../../../src/features/chat/calls/call-controller.ts';
import { MESSENGER_IDS } from '../../../src/mocks/messaging.mock.ts';
import { MOCK_ME } from '../../../src/mocks/people.mock.ts';
import { DEFAULT_SCENARIO } from '../../../src/mocks/scenario.ts';
import { fakeMedia } from './fakes.ts';

const disposers: (() => void)[] = [];

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

function setup() {
  const loaded = createInProcessTransport({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    latencyScale: 0,
    deltaSink: () => undefined,
  });
  const handle: ApiFacade = createApiFacade(loaded.transport);
  disposers.push(() => {
    handle.dispose();
    loaded.dispose();
  });
  const media = fakeMedia();
  const controller = new CallController({
    api: handle.client,
    media,
    self: () => Promise.resolve(MOCK_ME.id),
    transport: 'loopback',
  });
  return { handle, media, controller };
}

/** Listens (as the overlay does) and waits for the realtime connection: events flow only over an open one. */
async function listening(handle: ApiFacade, controller: CallController): Promise<void> {
  controller.listen();
  let open = false;
  const off = handle.client.subscribe((event) => {
    if (event.type === 'realtime.status' && event.status === 'open') open = true;
  });
  await vi.waitFor(() => {
    expect(open).toBe(true);
  });
  off();
}

/** The newest message of a conversation (the call log line). */
async function lastMessage(handle: ApiFacade, conversationId: string): Promise<Message | undefined> {
  const page = await handle.client.listMessages(conversationId, { limit: 1 });
  return page.data.at(-1);
}

describe('calls', () => {
  it('calls, is answered, mutes and turns the camera off, shares a screen, leaves; the log says how long', async () => {
    const { handle, media, controller } = setup();
    await listening(handle, controller);
    await controller.start(MESSENGER_IDS.alex, 'video');
    expect(media.getUserMedia).toHaveBeenCalledWith({ audio: true, video: true });
    expect(['outgoing', 'active']).toContain(controller.getSnapshot().phase);
    expect((await lastMessage(handle, MESSENGER_IDS.alex))?.parts?.[0]).toMatchObject({
      type: 'call',
      outcome: 'ongoing',
      media: 'video',
    });
    await vi.waitFor(() => {
      expect(controller.getSnapshot().phase).toBe('active');
    });
    controller.toggleMute();
    controller.toggleCamera();
    const snapshot = controller.getSnapshot();
    expect(snapshot.muted).toBe(true);
    expect(snapshot.camera).toBe(false);
    expect(snapshot.local?.getAudioTracks()[0]?.enabled).toBe(false);
    await controller.toggleScreen();
    expect(controller.getSnapshot().screen).not.toBeNull();
    await controller.toggleScreen();
    expect(controller.getSnapshot().screen).toBeNull();
    controller.minimize();
    expect(controller.getSnapshot().minimized).toBe(true);
    controller.expand();
    await controller.leave();
    expect(controller.getSnapshot().phase).toBe('idle');
    await vi.waitFor(async () => {
      expect((await lastMessage(handle, MESSENGER_IDS.alex))?.parts?.[0]).toMatchObject({ outcome: 'completed' });
    });
  });

  it('an incoming call rings; accepting without video answers by voice only; a second call while busy is refused', async () => {
    const { handle, media, controller } = setup();
    await listening(handle, controller);
    await handle.simulateCall(null, 'video');
    await vi.waitFor(() => {
      expect(controller.getSnapshot().phase).toBe('incoming');
    });
    await controller.accept(false);
    expect(media.getUserMedia).toHaveBeenLastCalledWith({ audio: true, video: false });
    expect(controller.getSnapshot().phase).toBe('active');
    await controller.start(MESSENGER_IDS.priya, 'audio');
    expect(controller.getSnapshot().notice).toBe('busy');
    await controller.leave();
  });

  it('declining an incoming call ends it and logs it declined', async () => {
    const { handle, controller } = setup();
    await listening(handle, controller);
    await handle.simulateCall(MESSENGER_IDS.alex, 'audio');
    await vi.waitFor(() => {
      expect(controller.getSnapshot().phase).toBe('incoming');
    });
    await controller.decline();
    expect(controller.getSnapshot().phase).toBe('idle');
    await vi.waitFor(async () => {
      expect((await lastMessage(handle, MESSENGER_IDS.alex))?.parts?.[0]).toMatchObject({ outcome: 'declined' });
    });
  });

  it('a refused camera says so and calls nobody', async () => {
    const { handle, media, controller } = setup();
    media.refuse = true;
    const before = await lastMessage(handle, MESSENGER_IDS.alex);
    await controller.start(MESSENGER_IDS.alex, 'video');
    expect(controller.getSnapshot().notice).toBe('refused');
    expect(controller.getSnapshot().phase).toBe('idle');
    expect((await lastMessage(handle, MESSENGER_IDS.alex))?.id).toBe(before?.id);
  });
});

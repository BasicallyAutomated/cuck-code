/**
 * The delta channel across worker respawns, end to end: both REAL workers wired by the composition root
 * (createWorkerServices), one of them killed mid-stream — terminated, then its 'error' event fired, which is
 * what a crash looks like to the managed runtime. Nothing here calls renderMessages: a stream's text can
 * only reach the store through the delta channel and the stream's own final.
 *  - markdown.worker killed: `requestDeltaPort` makes a new channel, api.worker re-opens the live stream in
 *    full on it, and that same stream completes and renders exactly like a one-shot render.
 *  - api.worker killed: the stream it served dies with it (an error outcome; closeStream keeps what had
 *    arrived). `connectDeltaPort` gives the respawned api.worker a channel to the surviving markdown.worker,
 *    and the next stream shows text live (before it completes), completes and renders.
 */
import 'virtual:brand-tokens.css';
import '@cuckcode/ui/internal/styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { brand } from '#brand';
import type { StreamLifecycleEvent } from '../../../src/api/contract/index.ts';
import { createWorkerServices, type WorkerServices } from '../../../src/app/services.ts';
import { MarkdownBlocks, type RenderedMessage } from '../../../src/app/markdown/index.ts';
import { MOCK_CONVERSATION_IDS, STREAM_REPLY_TEXT } from '../../../src/mocks/chat.mock.ts';
import { resolveText } from '../../../src/mocks/placeholders.ts';
import { DEFAULT_SCENARIO } from '../../../src/mocks/scenario.ts';
import { UiProvider } from '@cuckcode/ui';

const STRINGS = { footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back to reference {n}' };
const EXPECTED = resolveText(STREAM_REPLY_TEXT.send, { appName: brand.app.name });
const CONVERSATION = MOCK_CONVERSATION_IDS.welcome;
/** Half the real pacing: a reply streams for a few seconds, longer than a respawn takes. */
const LATENCY_SCALE = 0.5;
const STREAM_TIMEOUT_MS = 20_000;

interface Spawner {
  readonly spawned: Worker[];
  readonly spawn: () => Worker;
  /** Crashes the current worker as the managed runtime sees a crash. */
  readonly kill: () => void;
}

function spawner(create: () => Worker): Spawner {
  const spawned: Worker[] = [];
  return {
    spawned,
    spawn: () => {
      const worker = create();
      spawned.push(worker);
      return worker;
    },
    kill: () => {
      const worker = spawned.at(-1);
      if (!worker) throw new Error('no worker to kill');
      // The 'error' event first, as an uncaught exception raises it: the managed runtime then terminates the
      // worker itself (WebKit delivers no event dispatched on a Worker that was already terminated).
      worker.dispatchEvent(new Event('error'));
      worker.terminate();
    },
  };
}

const live: WorkerServices[] = [];

afterEach(async () => {
  await cleanup();
  for (const services of live.splice(0)) {
    services.apiHandle.dispose();
    services.markdown.dispose();
  }
});

function start() {
  const api = spawner(
    () =>
      new Worker(new URL('../../../src/api/worker/api.worker.ts', import.meta.url), { type: 'module', name: 'api' }),
  );
  const markdown = spawner(
    () =>
      new Worker(new URL('../../../src/workers/markdown/markdown.worker.ts', import.meta.url), {
        type: 'module',
        name: 'markdown',
      }),
  );
  const services = createWorkerServices({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    strings: STRINGS,
    catalogHash: 'delta-respawn',
    latencyScale: LATENCY_SCALE,
    spawnApi: api.spawn,
    spawnMarkdown: markdown.spawn,
  });
  live.push(services);
  return { services, api, markdown };
}

/** Sends a message the way the chat does: the assistant's row is opened as a stream under its client id. */
function stream(services: WorkerServices, suffix: string) {
  const docId = `doc-${suffix}`;
  const events: StreamLifecycleEvent[] = [];
  services.markdown.openStream(docId, CONVERSATION);
  const handle = services.apiHandle.client.sendMessage(
    CONVERSATION,
    { clientMessageId: `user-${suffix}`, assistantClientMessageId: docId, content: 'Hello' },
    { onEvent: (event) => events.push(event) },
  );
  const completed = (): boolean => events.some((event) => event.type === 'message.completed');
  return { docId, handle, completed };
}

async function renderedText(message: RenderedMessage | undefined): Promise<string> {
  if (!message) throw new Error('nothing rendered');
  const screen = await render(
    <UiProvider>
      <MarkdownBlocks message={message} />
    </UiProvider>,
  );
  const text = screen.container.textContent;
  await cleanup();
  return text;
}

/** The streamed render shows exactly what a one-shot render of the full reply shows. */
async function expectRendersLikeOneShot(services: WorkerServices, docId: string): Promise<void> {
  const streamed = services.markdown.store.get(docId);
  expect(streamed).toMatchObject({ status: 'ready', streaming: false, plainText: EXPECTED });
  await services.markdown.renderMessages([{ key: 'one-shot', content: EXPECTED, conversationId: CONVERSATION }]);
  const text = await renderedText(streamed);
  expect(text).toContain('pnpm check:host');
  expect(text).toBe(await renderedText(services.markdown.store.get('one-shot')));
}

describe('delta channel across worker respawns (real workers)', () => {
  it(
    'markdown.worker killed mid-stream: the stream is re-opened on a new channel and completes',
    { timeout: 60_000 },
    async () => {
      const { services, markdown } = start();
      await Promise.all([services.apiHandle.ready, services.markdown.ready]);
      const reply = stream(services, 'm');
      await expect
        .poll(() => services.markdown.textOf(reply.docId).length, { timeout: STREAM_TIMEOUT_MS })
        .toBeGreaterThan(80);
      expect(reply.completed()).toBe(false);
      const shown = services.markdown.textOf(reply.docId);
      markdown.kill();

      await expect(reply.handle.done).resolves.toMatchObject({ kind: 'completed' });
      // Only the stream's own final, from the respawned worker, can end it here.
      await expect
        .poll(() => services.markdown.store.get(reply.docId)?.streaming, { timeout: STREAM_TIMEOUT_MS })
        .toBe(false);
      expect(markdown.spawned).toHaveLength(2);
      expect(EXPECTED.startsWith(shown)).toBe(true);
      await expectRendersLikeOneShot(services, reply.docId);
    },
  );

  it(
    'api.worker killed mid-stream: that stream ends with what arrived; the next one streams over a new channel',
    { timeout: 60_000 },
    async () => {
      const { services, api, markdown } = start();
      await Promise.all([services.apiHandle.ready, services.markdown.ready]);
      const first = stream(services, 'a1');
      await expect
        .poll(() => services.markdown.textOf(first.docId).length, { timeout: STREAM_TIMEOUT_MS })
        .toBeGreaterThan(80);
      expect(first.completed()).toBe(false);
      api.kill();

      // The reply died with its worker: the chat ends the row with what it showed.
      await expect(first.handle.done).resolves.toMatchObject({ kind: 'error' });
      services.markdown.closeStream?.(first.docId);
      const ended = services.markdown.store.get(first.docId);
      expect(ended?.streaming).toBe(false);
      expect(ended?.plainText.length).toBeGreaterThan(80);
      expect(EXPECTED.startsWith(ended?.plainText ?? '')).toBe(true);

      // The next stream waits for the respawned api.worker; its text arrives live through the new channel.
      const second = stream(services, 'a2');
      await expect
        .poll(() => services.markdown.textOf(second.docId).length, { timeout: STREAM_TIMEOUT_MS })
        .toBeGreaterThan(0);
      expect(second.completed()).toBe(false);
      await expect(second.handle.done).resolves.toMatchObject({ kind: 'completed' });
      await expect
        .poll(() => services.markdown.store.get(second.docId)?.streaming, { timeout: STREAM_TIMEOUT_MS })
        .toBe(false);
      expect(api.spawned).toHaveLength(2);
      expect(markdown.spawned).toHaveLength(1);
      await expectRendersLikeOneShot(services, second.docId);
    },
  );
});

/**
 * The app in a real engine with REAL workers, for browser tests of the chat page: api.worker (MockBackend) serves
 * every request and markdown.worker every render; the whole app router renders (shell, sidebar, chat page), like
 * main.tsx does. Since one chat step 17 the old assistant view and its StreamManager (the scripted streams this
 * harness used to play) are gone: an assistant chat is the one chat's surface.
 */
import 'virtual:brand-tokens.css';
import 'virtual:brand-fonts';
import '@cuckcode/ui/internal/styles/index.css';
import { createMemoryRouter, type InitialEntry } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { createApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { buildRoutes } from '../../../src/app/router.tsx';
import type { AppServices } from '../../../src/app/services.ts';
import { catalogHash } from '../../../src/copy/index.ts';
import { createWorkerMarkdownClient } from '../../../src/app/markdown/client.ts';
import type { MarkdownClient } from '../../../src/app/markdown/index.ts';
import { disposeChatRuntime } from '../../../src/features/chat/state/runtime.ts';
import { DEFAULT_SCENARIO, type MockScenario } from '../../../src/mocks/scenario.ts';
import type { WorkerLike } from '../../../src/workers/rpc/managed.ts';
import { createFakePlatform, createTestQueryClient, TestProviders } from '../../unit/shell/harness.tsx';

const STRINGS = { footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back to reference {n}' };

export interface ChatBrowserEnv {
  readonly services: AppServices;
  readonly apiHandle: ApiClientHandle;
  readonly markdown: MarkdownClient;
  dispose(): void;
}

export interface ChatBrowserEnvOptions {
  /** Mock backend scenario; default: everything succeeds. */
  readonly scenario?: MockScenario;
}

export function createChatBrowserEnv(options: ChatBrowserEnvOptions = {}): ChatBrowserEnv {
  const markdownChannel = new MessageChannel();
  const markdown = createWorkerMarkdownClient({
    strings: STRINGS,
    catalogHash: catalogHash(),
    deltaPort: markdownChannel.port2,
    spawn: (): WorkerLike =>
      new Worker(new URL('../../../src/workers/markdown/markdown.worker.ts', import.meta.url), {
        type: 'module',
        name: 'markdown',
      }),
  });
  const apiHandle = createApiClient({
    scenario: options.scenario ?? DEFAULT_SCENARIO,
    seed: 1,
    deltaPort: markdownChannel.port1,
    latencyScale: 0.05,
  });
  const services: AppServices = {
    platform: createFakePlatform(),
    api: apiHandle.client,
    apiHandle,
    markdown,
    queryClient: createTestQueryClient(),
  };
  return {
    services,
    apiHandle,
    markdown,
    dispose() {
      disposeChatRuntime(services);
      apiHandle.dispose();
      markdown.dispose();
      markdownChannel.port1.close();
    },
  };
}

/** Renders the whole app (shell + chat route) at `path` (a location with its state too) in a desktop-sized viewport. */
export async function renderApp(env: ChatBrowserEnv, path: InitialEntry, size = { width: 1280, height: 800 }) {
  await page.viewport(size.width, size.height);
  const router = createMemoryRouter(buildRoutes(false), { initialEntries: [path] });
  const screen = await render(
    <TestProviders services={env.services}>
      <RouterProvider router={router} />
    </TestProviders>,
  );
  return { screen, router };
}

/** The next animation frame (or 50 ms, when the page is hidden and frames stop). */
export const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, 50);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve();
    });
  });

/** Waits for `predicate` (polled every frame), failing after `timeoutMs`. */
export async function until(predicate: () => boolean, timeoutMs = 20_000, what = 'condition'): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await nextFrame();
  }
}

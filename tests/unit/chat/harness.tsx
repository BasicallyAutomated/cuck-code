/**
 * Chat test environment for jsdom: the real MockBackend in-process (createInProcessApiClient, latency 0) and
 * the real markdown engine in-process, joined like the app joins the workers — api deltas go straight to the
 * markdown client (optionally held by the test, to control exactly what one "frame" contains).
 */
import { act, render, type RenderResult } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach } from 'vitest';
import { VirtuosoMockContext } from 'react-virtuoso';
import { createInProcessApiClient, type ApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import type { CursorPage, Message } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../../src/app/services.ts';
import { createInProcessClient, type InProcessClient } from '../../../src/app/markdown/inProcess.ts';
import { disposeChatRuntime, getChatRuntime, type ChatRuntime } from '../../../src/features/chat/state/runtime.ts';
import type { HistoryData } from '../../../src/features/chat/state/queries.ts';
import type { LayoutController } from '../../../src/lib/layout.ts';
import { generateThread } from '../../../src/mocks/chat.mock.ts';
import { DEFAULT_SCENARIO, parseMockScenario } from '../../../src/mocks/scenario.ts';
import type { DeltaPortMessage } from '../../../src/workers/markdown/protocol.ts';
import type { Platform } from '../../../src/platform/index.ts';
import { createFakePlatform, createTestServices, TestProviders } from '../shell/harness.tsx';

export const STRINGS = { footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back to reference {n}' };

export interface ChatTestEnv {
  readonly apiHandle: ApiClientHandle;
  readonly markdown: InProcessClient;
  readonly services: AppServices;
  readonly runtime: ChatRuntime;
  /** Deltas api → markdown held back by the test (when created with `holdDeltas`). */
  readonly held: DeltaPortMessage[];
  /** Forwards held deltas (all, or the first `count`) to the markdown engine. */
  release(count?: number): void;
  dispose(): void;
}

export interface ChatTestEnvOptions {
  readonly mock?: string;
  readonly holdDeltas?: boolean;
  /** Markdown stream coalescing interval (default: never on its own — the test flushes). */
  readonly flushDelayMs?: number;
  /** Replaces the ApiClient the chat uses (the in-process backend still serves the dev hooks). */
  readonly api?: ApiClient;
  /** Platform capabilities to add (a voice stream, media for calls). */
  readonly platform?: Partial<Platform>;
}

const live: ChatTestEnv[] = [];

export function createChatTestEnv(options: ChatTestEnvOptions = {}): ChatTestEnv {
  const markdown = createInProcessClient({
    strings: STRINGS,
    catalogHash: 'chat-test',
    flushDelayMs: options.flushDelayMs ?? 1e9,
  });
  const held: DeltaPortMessage[] = [];
  let holding = options.holdDeltas === true;
  const apiHandle = createInProcessApiClient({
    scenario: options.mock === undefined ? DEFAULT_SCENARIO : parseMockScenario(options.mock).scenario,
    seed: 1,
    latencyScale: 0,
    deltaSink: (message) => {
      if (holding) held.push(message);
      else markdown.acceptDelta(message);
    },
  });
  const services: AppServices = {
    ...createTestServices({
      api: options.api ?? apiHandle.client,
      apiHandle,
      ...(options.platform === undefined ? {} : { platform: createFakePlatform(options.platform) }),
    }),
    markdown,
  };
  const runtime = getChatRuntime(services);
  const env: ChatTestEnv = {
    apiHandle,
    markdown,
    services,
    runtime,
    held,
    release(count) {
      const batch = held.splice(0, count ?? held.length);
      for (const message of batch) markdown.acceptDelta(message);
      if (count === undefined) holding = false;
    },
    dispose() {
      disposeChatRuntime(services);
      apiHandle.dispose();
      markdown.dispose();
    },
  };
  live.push(env);
  return env;
}

export function disposeChatTestEnvs(): void {
  for (const env of live.splice(0)) env.dispose();
}

/** One page holding `messages` (both ends closed). */
export function pageOf(messages: readonly Message[], prevCursor: string | null = null): CursorPage<Message> {
  return { data: messages, prevCursor, nextCursor: null };
}

export function historyOf(...pages: CursorPage<Message>[]): HistoryData {
  return { pages, pageParams: pages.map(() => null) };
}

/** A seeded thread: parsed and inserted into the conversation's timeline exactly like history is. */
export async function seedThread(env: ChatTestEnv, conversationId: string, count: number): Promise<Message[]> {
  await env.markdown.ready;
  const messages = generateThread(1, count, conversationId);
  await env.runtime.timeline(conversationId).sync(historyOf(pageOf(messages)));
  return messages;
}

export function renderWithChat(env: ChatTestEnv, ui: ReactNode, layout?: LayoutController): RenderResult {
  return render(
    <TestProviders services={env.services} {...(layout === undefined ? {} : { layout })}>
      <VirtuosoMockContext value={{ viewportHeight: 4000, itemHeight: 100 }}>{ui}</VirtuosoMockContext>
    </TestProviders>,
  );
}

/** Lets queued microtasks and zero-delay timers (the in-process backend and engine) run. */
export async function settle(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

/**
 * jsdom has no layout: every element's offsetHeight is 0, and Virtuoso skips the initial scroll to the last
 * item (and never reveals the list) for a scroller that reports no height. Mocked measurements cover the
 * rest (VirtuosoMockContext); this gives the scroller a height for the tests in the calling file.
 */
export function stubJsdomScrollerHeight(height = 4000): void {
  let original: PropertyDescriptor | undefined;
  beforeEach(() => {
    original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => height });
  });
  afterEach(() => {
    if (original) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', original);
  });
}

/** Mount settle time for the timeline: Virtuoso confirms its initial scroll after a 150 ms debounce. */
export async function waitForTimeline(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 300);
    });
  });
}

/** The value, or a test failure naming what was missing (instead of a non-null assertion). */
export function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`${what} missing`);
  return value;
}

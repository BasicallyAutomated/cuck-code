/**
 * Test harness for the shell and page tests: a fake platform (in-memory storage, recorded native calls), a
 * controllable layout controller, and a provider stack mirroring main.tsx + App.tsx for routes mounted in a
 * memory router.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderResult } from '@testing-library/react';
import { StrictMode, useState, type ReactNode } from 'react';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { vi, type Mock } from 'vitest';
import type { ApiEvent } from '../../../src/api/contract/index.ts';
import type { ApiClient, ApiClientHandle } from '../../../src/api/index.ts';
import { PrefetcherContext } from '../../../src/app/prefetch/intent.ts';
import type { Prefetcher } from '../../../src/app/prefetch/prefetcher.ts';
import { ServicesContext, type AppServices } from '../../../src/app/services.ts';
import { LayoutControllerContext } from '../../../src/app/shell/layout.ts';
import { ShortcutsContext } from '../../../src/app/shell/shortcuts.ts';
import type { MarkdownClient } from '../../../src/app/markdown/index.ts';
import { createShortcutRegistry, type ShortcutRegistry } from '../../../src/lib/keyboard.ts';
import type { LayoutClass, LayoutController } from '../../../src/lib/layout.ts';
import type { Platform, PlatformStorage, ResolvedTheme } from '../../../src/platform/types.ts';
import { THEMES } from 'virtual:brand-themes';
import {
  createPersonalizeController,
  createThemeController,
  createZoomController,
  ThemeContext,
} from '../../../src/theme/index.ts';
import { UiProvider } from '@cuckcode/ui';

export interface MemoryStorage extends PlatformStorage {
  readonly entries: Map<string, string>;
}

export function createMemoryStorage(initial: Readonly<Record<string, string>> = {}): MemoryStorage {
  const entries = new Map(Object.entries(initial));
  return {
    entries,
    get: (key) => entries.get(key) ?? null,
    set: (key, value) => {
      entries.set(key, value);
    },
    remove: (key) => {
      entries.delete(key);
    },
  };
}

/** The recorded native calls of a fake platform (assert on these; the Platform members are methods). */
export interface FakePlatformMocks {
  readonly openExternal: Mock<Platform['openExternal']>;
  readonly copyText: Mock<Platform['copyText']>;
  readonly applyThemePreference: Mock<Platform['applyThemePreference']>;
  readonly revealWindow: Mock<Platform['revealWindow']>;
  readonly setZoom: Mock<Platform['setZoom']>;
  readonly log: Mock<Platform['log']>;
  readonly reportError: Mock<Platform['reportError']>;
}

export interface FakePlatform extends Platform {
  readonly storage: MemoryStorage;
  readonly mocks: FakePlatformMocks;
  /** Simulates an OS theme change (what `prefers-color-scheme` reports from now on). */
  emitSystemTheme(theme: ResolvedTheme): void;
}

export function createFakePlatform(overrides: Partial<Platform> = {}, storage = createMemoryStorage()): FakePlatform {
  let media: ResolvedTheme = 'light';
  const listeners = new Set<(theme: ResolvedTheme) => void>();
  const mocks: FakePlatformMocks = {
    openExternal: vi.fn<Platform['openExternal']>(() => Promise.resolve(true)),
    copyText: vi.fn<Platform['copyText']>(() => Promise.resolve(true)),
    applyThemePreference: vi.fn<Platform['applyThemePreference']>(() => Promise.resolve()),
    revealWindow: vi.fn<Platform['revealWindow']>(() => Promise.resolve()),
    setZoom: vi.fn<Platform['setZoom']>(() => Promise.resolve()),
    log: vi.fn<Platform['log']>(),
    reportError: vi.fn<Platform['reportError']>(),
  };
  const base: Platform = {
    kind: 'web',
    os: 'linux',
    formFactor: 'desktop',
    modKey: 'ctrl',
    finePointer: true,
    ...mocks,
    systemTheme: () => media,
    subscribeSystemTheme: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    storage,
  };
  return {
    ...base,
    ...overrides,
    storage,
    mocks,
    emitSystemTheme(theme) {
      media = theme;
      for (const listener of [...listeners]) listener(theme);
    },
  };
}

export interface FakeLayoutController extends LayoutController {
  set(layout: LayoutClass): void;
}

/** A layout controller driven by the test (jsdom has no matchMedia, and no layout). */
export function createFakeLayoutController(initial: LayoutClass): FakeLayoutController {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      listeners.clear();
    },
    set(layout) {
      current = layout;
      document.documentElement.setAttribute('data-layout', layout);
      for (const listener of [...listeners]) listener();
    },
  };
}

/** Never called by the shell/page tests; present because AppServices requires one. */
const unusedMarkdown = new Proxy({} as MarkdownClient, {
  get: () => {
    throw new Error('markdown client is not available in this test');
  },
});

export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Number.POSITIVE_INFINITY, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  });
}

export interface TestServicesOptions {
  readonly platform?: FakePlatform;
  readonly api?: ApiClient;
  readonly apiHandle?: ApiClientHandle;
  readonly queryClient?: QueryClient;
  /** A markdown client (default: one that throws when used, so a test proves the pipeline is never asked). */
  readonly markdown?: MarkdownClient;
}

export function createTestServices(options: TestServicesOptions = {}): AppServices & { platform: FakePlatform } {
  const platform = options.platform ?? createFakePlatform();
  // No ApiClient given: every request fails (its section shows the error state), and `subscribe` (realtime and
  // session events, which the shell's essentials follow) delivers nothing.
  const api =
    options.api ??
    new Proxy({} as ApiClient, {
      get: (_target, property) =>
        property === 'subscribe'
          ? () => () => undefined
          : () => Promise.reject(new Error('no ApiClient was given to this test')),
    });
  const apiHandle: ApiClientHandle = options.apiHandle ?? {
    client: api,
    ready: Promise.resolve(),
    requestLog: () => Promise.resolve([]),
    dispose: () => undefined,
  };
  return {
    platform,
    api,
    apiHandle,
    markdown: options.markdown ?? unusedMarkdown,
    queryClient: options.queryClient ?? createTestQueryClient(),
  };
}

export interface ProvidersOptions {
  readonly services: AppServices;
  readonly layout?: LayoutController;
  /** The shortcut registry to provide (default: a fresh one, never attached). Attach it to dispatch real keys. */
  readonly shortcuts?: ShortcutRegistry;
  /** The app's prefetcher (default: none, like an isolated test: rows and links report no intent). */
  readonly prefetcher?: Prefetcher;
}

/** main.tsx + App.tsx providers, minus the router. */
export function TestProviders({
  services,
  layout,
  shortcuts: givenShortcuts,
  prefetcher,
  children,
}: ProvidersOptions & { readonly children: ReactNode }) {
  const [themeServices] = useState(() => ({
    theme: createThemeController({ platform: services.platform, events: null }),
    zoom: createZoomController({ platform: services.platform }),
    personalize: createPersonalizeController({
      platform: services.platform,
      themes: THEMES,
      loadReadingFont: null,
      events: null,
    }),
  }));
  const [shortcuts] = useState(
    () => givenShortcuts ?? createShortcutRegistry({ runtime: services.platform.kind, os: services.platform.os }),
  );
  return (
    <StrictMode>
      <ServicesContext value={services}>
        <QueryClientProvider client={services.queryClient}>
          <UiProvider>
            <ThemeContext value={themeServices}>
              <ShortcutsContext value={shortcuts}>
                <LayoutControllerContext value={layout ?? null}>
                  <PrefetcherContext value={prefetcher ?? null}>{children}</PrefetcherContext>
                </LayoutControllerContext>
              </ShortcutsContext>
            </ThemeContext>
          </UiProvider>
        </QueryClientProvider>
      </ServicesContext>
    </StrictMode>
  );
}

export interface RenderRoutesOptions extends ProvidersOptions {
  readonly initialEntries?: readonly string[];
}

export function renderRoutes(
  routes: RouteObject[],
  options: RenderRoutesOptions,
): RenderResult & { readonly router: ReturnType<typeof createMemoryRouter> } {
  const router = createMemoryRouter(routes, { initialEntries: [...(options.initialEntries ?? ['/'])] });
  const result = render(
    <TestProviders
      services={options.services}
      {...(options.layout ? { layout: options.layout } : {})}
      {...(options.shortcuts ? { shortcuts: options.shortcuts } : {})}
      {...(options.prefetcher ? { prefetcher: options.prefetcher } : {})}
    >
      <RouterProvider router={router} />
    </TestProviders>,
  );
  return Object.assign(result, { router });
}

/** An ApiClient with only the given methods; calling any other fails the test loudly. */
export function createFakeApi(methods: Partial<ApiClient>): ApiClient {
  return new Proxy(methods as ApiClient, {
    get: (target, property) => {
      const method: unknown = Reflect.get(target, property);
      if (method === undefined) throw new Error(`unexpected ApiClient.${String(property)} call in this test`);
      return method;
    },
  });
}

export interface ApiWithEvents {
  readonly api: ApiClient;
  /** Pushes an event to every current `subscribe` listener. */
  readonly emit: (event: ApiEvent) => void;
  readonly listenerCount: () => number;
}

/** `client` with `subscribe` taken over by the test (every other method passes through). */
export function withApiEvents(client: ApiClient): ApiWithEvents {
  const listeners = new Set<(event: ApiEvent) => void>();
  const api = new Proxy(client, {
    get: (target, property): unknown => {
      if (property !== 'subscribe') return Reflect.get(target, property) as unknown;
      return (listener: (event: ApiEvent) => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      };
    },
  });
  return {
    api,
    emit: (event) => {
      for (const listener of [...listeners]) listener(event);
    },
    listenerCount: () => listeners.size,
  };
}

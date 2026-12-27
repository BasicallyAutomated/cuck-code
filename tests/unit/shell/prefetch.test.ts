/**
 * The prefetch rules (src/app/prefetch): what an intent starts, when it starts nothing (an unknown or the current
 * page, a save-data connection, a fresh page), the hover delay, and the idle prefetch's choice of tabs. Targets are
 * SYNTHETIC (no real feature), so removing any feature never breaks this file; one case derives the targets from
 * manifests to prove a disabled feature leaves nothing to prefetch.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deriveFeatures, type NavEntry, type PrefetchTarget } from '../../../src/app/features/derive.ts';
import { defineFeature, type FeatureManifest, type PrefetchContext } from '../../../src/app/features/manifest.ts';
import { browserConnection } from '../../../src/app/prefetch/connection.ts';
import { idleAllowed, idleRoutes, startIdlePrefetch } from '../../../src/app/prefetch/idle.ts';
import {
  createIntentHandlers,
  PrefetcherContext,
  useHighlightIntent,
  usePrefetchIntent,
  useRowIntent,
} from '../../../src/app/prefetch/intent.ts';
import { ServicesContext, type AppServices } from '../../../src/app/services.ts';
import {
  createPrefetcher,
  firstSegment,
  type ConnectionInfo,
  type Prefetcher,
} from '../../../src/app/prefetch/prefetcher.ts';
import type { RouteId } from '../../../src/app/route-paths.ts';
import type { LinkIntentHandlers } from '@cuckcode/ui';

const id = (name: string): RouteId => name as RouteId;
const Component = () => null;
const CONTEXT = { queryClient: {}, api: {}, layout: 'expanded' } as unknown as PrefetchContext;
const STALE_MS = 60_000;

interface Spies {
  readonly load: ReturnType<typeof vi.fn<() => Promise<{ Component: typeof Component }>>>;
  readonly prefetch: ReturnType<typeof vi.fn<(context: PrefetchContext) => Promise<unknown>>>;
}

function target(name: string): PrefetchTarget & Spies {
  const load = vi.fn(() => Promise.resolve({ Component }));
  const prefetch = vi.fn((_context: PrefetchContext): Promise<unknown> => Promise.resolve());
  return { routeId: id(name), segment: name, load, prefetch };
}

function setup(options: { current?: string; connection?: ConnectionInfo; targets?: readonly PrefetchTarget[] } = {}) {
  const alpha = target('alpha');
  const beta = target('beta');
  const clock = { now: 1_000 };
  const onSettled = vi.fn();
  const prefetcher = createPrefetcher({
    targets: options.targets ?? [alpha, beta],
    context: () => CONTEXT,
    currentPath: () => options.current ?? '/beta',
    staleMs: STALE_MS,
    connection: () => options.connection,
    now: () => clock.now,
    onSettled,
  });
  return { prefetcher, alpha, beta, clock, onSettled };
}

/** Lets the prefetcher's promise chains (load, prefetch, their catches) run. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('firstSegment', () => {
  it('reads the first path segment, ignoring search and hash', () => {
    expect(firstSegment('/chat/abc?x=1#y')).toBe('chat');
    expect(firstSegment('/people?team=t1')).toBe('people');
    expect(firstSegment('/')).toBe('');
  });
});

describe('createPrefetcher: intent', () => {
  it('starts the route code and the feature data, with the context', async () => {
    const { prefetcher, alpha, onSettled } = setup();
    expect(prefetcher.intent('/alpha?view=x')).toEqual({ status: 'started', code: true, data: true });
    await settle();
    expect(alpha.load).toHaveBeenCalledTimes(1);
    expect(alpha.prefetch).toHaveBeenCalledExactlyOnceWith(CONTEXT);
    expect(onSettled).toHaveBeenCalledWith('code', 'alpha', 'ok');
    expect(onSettled).toHaveBeenCalledWith('data', 'alpha', 'ok');
  });

  it('dedupes: at most once per staleness window, the code once', async () => {
    const { prefetcher, alpha, clock } = setup();
    prefetcher.intent('/alpha');
    expect(prefetcher.intent('/alpha')).toEqual({ status: 'skipped', reason: 'fresh' });
    clock.now += STALE_MS - 1;
    expect(prefetcher.intent('/alpha')).toEqual({ status: 'skipped', reason: 'fresh' });
    clock.now += 1;
    expect(prefetcher.intent('/alpha')).toEqual({ status: 'started', code: false, data: true });
    await settle();
    expect(alpha.load).toHaveBeenCalledTimes(1);
    expect(alpha.prefetch).toHaveBeenCalledTimes(2);
  });

  it('never prefetches the page on screen', () => {
    const { prefetcher, beta } = setup({ current: '/beta/thread-1' });
    expect(prefetcher.intent('/beta')).toEqual({ status: 'skipped', reason: 'current-page' });
    expect(beta.load).not.toHaveBeenCalled();
    expect(beta.prefetch).not.toHaveBeenCalled();
  });

  it('starts nothing on a connection that asked to save data', () => {
    const { prefetcher, alpha } = setup({ connection: { saveData: true, effectiveType: '4g' } });
    expect(prefetcher.intent('/alpha')).toEqual({ status: 'skipped', reason: 'save-data' });
    expect(alpha.load).not.toHaveBeenCalled();
    expect(alpha.prefetch).not.toHaveBeenCalled();
  });

  it('ignores paths that are no routed page', () => {
    const { prefetcher } = setup();
    expect(prefetcher.intent('/nowhere')).toEqual({ status: 'skipped', reason: 'unknown-route' });
    expect(prefetcher.intent('/')).toEqual({ status: 'skipped', reason: 'unknown-route' });
  });

  it('a target without data prefetches its code only', () => {
    const { routeId, segment, load } = target('gamma');
    const { prefetcher } = setup({ targets: [{ routeId, segment, load }] });
    expect(prefetcher.intent('/gamma')).toEqual({ status: 'started', code: true, data: false });
  });

  it('forgets a failure: logged, and tried again on the next intent', async () => {
    const { prefetcher, alpha, onSettled } = setup();
    alpha.load.mockRejectedValueOnce(new Error('chunk gone'));
    alpha.prefetch.mockRejectedValueOnce(new Error('offline'));
    prefetcher.intent('/alpha');
    await settle();
    expect(onSettled).toHaveBeenCalledWith('code', 'alpha', 'failed');
    expect(onSettled).toHaveBeenCalledWith('data', 'alpha', 'failed');
    expect(prefetcher.intent('/alpha')).toEqual({ status: 'started', code: true, data: true });
  });

  it('a prefetch that throws synchronously is caught like a rejection', async () => {
    const { prefetcher, alpha, onSettled } = setup();
    alpha.prefetch.mockImplementationOnce(() => {
      throw new Error('bug');
    });
    prefetcher.intent('/alpha');
    await settle();
    expect(onSettled).toHaveBeenCalledWith('data', 'alpha', 'failed');
  });
});

describe('createPrefetcher: records (rows that open a record of the page on screen)', () => {
  it('warms a record of the current page, once per staleness window per record', async () => {
    const { prefetcher, clock, onSettled } = setup({ current: '/beta' });
    const warm = vi.fn(() => Promise.resolve());
    expect(prefetcher.record(id('beta'), 'item-1', warm)).toEqual({ status: 'started', code: false, data: true });
    expect(prefetcher.record(id('beta'), 'item-1', warm)).toEqual({ status: 'skipped', reason: 'fresh' });
    // Another record, or the same key of another page, is its own entry.
    expect(prefetcher.record(id('beta'), 'item-2', warm).status).toBe('started');
    expect(prefetcher.record(id('alpha'), 'item-1', warm).status).toBe('started');
    clock.now += STALE_MS;
    expect(prefetcher.record(id('beta'), 'item-1', warm).status).toBe('started');
    await settle();
    expect(warm).toHaveBeenCalledTimes(4);
    expect(onSettled).toHaveBeenCalledWith('record', 'beta', 'ok');
  });

  it('starts nothing on a save-data connection', () => {
    const { prefetcher } = setup({ connection: { saveData: true } });
    const warm = vi.fn();
    expect(prefetcher.record(id('beta'), 'item-1', warm)).toEqual({ status: 'skipped', reason: 'save-data' });
    expect(warm).not.toHaveBeenCalled();
  });

  it('forgets a failure (a rejection or a throw): logged, and tried again on the next intent', async () => {
    const { prefetcher, onSettled } = setup();
    const warm = vi.fn((): Promise<void> => {
      throw new Error('bug');
    });
    prefetcher.record(id('beta'), 'item-1', warm);
    await settle();
    expect(onSettled).toHaveBeenCalledWith('record', 'beta', 'failed');
    warm.mockImplementationOnce(() => Promise.reject(new Error('offline')));
    expect(prefetcher.record(id('beta'), 'item-1', warm).status).toBe('started');
    await settle();
    expect(prefetcher.record(id('beta'), 'item-1', warm).status).toBe('started');
  });
});

describe('createPrefetcher: code', () => {
  it('loads the code of the given routes once, never the current page, never data', async () => {
    const { prefetcher, alpha, beta } = setup({ current: '/beta' });
    prefetcher.code([id('alpha'), id('beta'), id('unknown')]);
    prefetcher.code([id('alpha')]);
    await settle();
    expect(alpha.load).toHaveBeenCalledTimes(1);
    expect(beta.load).not.toHaveBeenCalled();
    expect(alpha.prefetch).not.toHaveBeenCalled();
  });
});

describe('prefetch targets (deriveFeatures)', () => {
  const load = () => Promise.resolve({ Component });
  const prefetch = () => Promise.resolve();
  const manifest = (name: string): FeatureManifest =>
    defineFeature({
      id: id(name),
      routes: [
        { id: id(name), titleKey: 'shell.routes.chat', load },
        { id: id(`${name}-extra`), titleKey: 'shell.routes.chat', load },
      ],
      nav: { icon: 'newChat', titleKey: 'shell.routes.chat', navPriority: 10 },
      prefetch,
    });
  const registry = { alpha: manifest('alpha'), beta: manifest('beta') } as unknown as Readonly<
    Record<RouteId, FeatureManifest>
  >;
  const derive = (enabled: readonly string[]) =>
    deriveFeatures(registry, enabled.map(id), {
      devSurfaces: false,
      preferredDefault: id('alpha'),
      pathOf: (route) => `/${route}`,
      segmentOf: (route) => route,
    });

  it('has one target per routed route; the feature prefetch on its main route only', () => {
    const targets = derive(['alpha', 'beta']).prefetchTargets;
    expect(targets.map((entry) => [entry.routeId, entry.segment, entry.prefetch !== undefined])).toEqual([
      ['alpha', 'alpha', true],
      ['alpha-extra', 'alpha-extra', false],
      ['beta', 'beta', true],
      ['beta-extra', 'beta-extra', false],
    ]);
  });

  it('a disabled feature has no target, so nothing of it is ever prefetched', () => {
    const { prefetchTargets } = derive(['alpha']);
    expect(prefetchTargets.map((entry) => entry.routeId)).not.toContain('beta');
    const prefetcher = createPrefetcher({
      targets: prefetchTargets,
      context: () => CONTEXT,
      currentPath: () => '/alpha',
      staleMs: STALE_MS,
    });
    expect(prefetcher.intent('/beta')).toEqual({ status: 'skipped', reason: 'unknown-route' });
  });
});

describe('createIntentHandlers', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const pointer = (pointerType: string) => ({ pointerType }) as Parameters<LinkIntentHandlers['onPointerEnter']>[0];
  const any = {} as never;

  function handlers() {
    const intent = vi.fn();
    return { intent, events: createIntentHandlers('/alpha', { intent }, 80) };
  }

  it('a resting mouse starts the prefetch after the hover delay, not before', () => {
    const { intent, events } = handlers();
    events.onPointerEnter(pointer('mouse'));
    vi.advanceTimersByTime(79);
    expect(intent).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(intent).toHaveBeenCalledExactlyOnceWith('/alpha');
  });

  it('a pointer passing over (leaving within the delay) starts nothing', () => {
    const { intent, events } = handlers();
    events.onPointerEnter(pointer('mouse'));
    vi.advanceTimersByTime(50);
    events.onPointerLeave(pointer('mouse'));
    vi.advanceTimersByTime(500);
    expect(intent).not.toHaveBeenCalled();
  });

  it('keyboard focus, a touch and a press start it at once', () => {
    for (const fire of [
      (events: LinkIntentHandlers) => {
        events.onFocus(any);
      },
      (events: LinkIntentHandlers) => {
        events.onTouchStart(any);
      },
      (events: LinkIntentHandlers) => {
        events.onPointerDown(pointer('mouse'));
      },
    ]) {
      const { intent, events } = handlers();
      fire(events);
      expect(intent).toHaveBeenCalledExactlyOnceWith('/alpha');
    }
  });

  it('a touch pointer has no hover: its pointerenter waits for the touch itself', () => {
    const { intent, events } = handlers();
    events.onPointerEnter(pointer('touch'));
    vi.advanceTimersByTime(500);
    expect(intent).not.toHaveBeenCalled();
  });

  it('cancel drops a pending hover (the link unmounted or changed its destination)', () => {
    const { intent, events } = handlers();
    events.onPointerEnter(pointer('pen'));
    events.cancel();
    vi.advanceTimersByTime(500);
    expect(intent).not.toHaveBeenCalled();
  });
});

describe('usePrefetchIntent', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives a non-link control the same handlers, and drops a pending hover on unmount', () => {
    const intent = vi.fn();
    const prefetcher = createPrefetcher({ targets: [], context: () => CONTEXT, currentPath: () => '/', staleMs: 0 });
    const spy = { ...prefetcher, intent };
    const wrapper = ({ children }: { readonly children: ReactNode }) =>
      createElement(PrefetcherContext, { value: spy }, children);
    const { result, unmount } = renderHook(() => usePrefetchIntent('/alpha'), { wrapper });
    result.current.onFocus?.({} as never);
    expect(intent).toHaveBeenCalledExactlyOnceWith('/alpha');
    result.current.onPointerEnter?.({ pointerType: 'mouse' } as never);
    unmount();
    vi.advanceTimersByTime(500);
    expect(intent).toHaveBeenCalledTimes(1);
  });

  it('without a prefetcher (isolated tests), no handlers', () => {
    const { result } = renderHook(() => usePrefetchIntent('/alpha'));
    expect(result.current).toEqual({});
  });
});

/** A prefetcher whose `intent` is a spy, provided to the hook under test. */
/** A real prefetcher (the browser's connection) whose `intent` is a spy, and a spy on its `record`. */
function spyPrefetcher(staleMs = 0) {
  const intent = vi.fn();
  const prefetcher = createPrefetcher({
    targets: [],
    context: () => CONTEXT,
    currentPath: () => '/',
    staleMs,
    connection: browserConnection,
  });
  const record = vi.fn<Prefetcher['record']>((routeId, key, warm) => prefetcher.record(routeId, key, warm));
  const queryClient = new QueryClient();
  const api = {} as AppServices['api'];
  const wrapper = ({ children }: { readonly children: ReactNode }) =>
    createElement(
      PrefetcherContext,
      { value: { ...prefetcher, intent, record } },
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(ServicesContext, { value: { api } as AppServices }, children),
      ),
    );
  return { intent, record, wrapper, queryClient, api };
}

describe('useHighlightIntent (the ⌘K palette)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a highlight that rests on a destination prefetches it; arrowing past one starts nothing', () => {
    const { intent, wrapper } = spyPrefetcher();
    const { result } = renderHook(() => useHighlightIntent(), { wrapper });
    result.current('/alpha');
    vi.advanceTimersByTime(40);
    result.current('/beta');
    vi.advanceTimersByTime(40);
    result.current(null);
    vi.advanceTimersByTime(500);
    expect(intent).not.toHaveBeenCalled();
    result.current('/beta');
    vi.advanceTimersByTime(500);
    expect(intent).toHaveBeenCalledExactlyOnceWith('/beta');
  });

  it('closing the palette (unmount) drops a pending highlight; without a prefetcher it does nothing', () => {
    const { intent, wrapper } = spyPrefetcher();
    const { result, unmount } = renderHook(() => useHighlightIntent(), { wrapper });
    result.current('/alpha');
    unmount();
    vi.advanceTimersByTime(500);
    expect(intent).not.toHaveBeenCalled();
    const isolated = renderHook(() => useHighlightIntent());
    expect(() => {
      isolated.result.current('/alpha');
      vi.advanceTimersByTime(500);
    }).not.toThrow();
  });
});

describe('useRowIntent (the chat conversation list, Files, People)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, 'connection');
  });

  it('a row’s gestures run the feature’s prefetch for its key, with the query client and the API', async () => {
    const { wrapper, queryClient, api } = spyPrefetcher();
    const prefetch = vi.fn();
    const { result } = renderHook(() => useRowIntent(id('chat'), prefetch), { wrapper });
    result.current?.handlersFor('conversation-1').onFocus({} as never);
    await vi.advanceTimersByTimeAsync(0);
    expect(prefetch).toHaveBeenCalledExactlyOnceWith('conversation-1', { queryClient, api });
    // A resting pointer waits for the hover delay, like a link.
    const handlers = result.current?.handlersFor('conversation-2');
    handlers?.onPointerEnter({ pointerType: 'mouse' } as never);
    await vi.advanceTimersByTimeAsync(10);
    expect(prefetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(prefetch).toHaveBeenLastCalledWith('conversation-2', { queryClient, api });
  });

  it('goes through the prefetcher’s record rules: once per staleness window per row, never on save-data', async () => {
    const { wrapper, record } = spyPrefetcher(STALE_MS);
    const prefetch = vi.fn((): unknown => {
      throw new Error('bug'); // a throwing prefetch is the row's failure, never the page's
    });
    const { result } = renderHook(() => useRowIntent(id('files'), prefetch), { wrapper });
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } });
    result.current?.handlersFor('file-1').onFocus({} as never);
    await vi.advanceTimersByTimeAsync(0);
    expect(prefetch).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, 'connection');
    result.current?.handlersFor('file-1').onFocus({} as never);
    await vi.advanceTimersByTimeAsync(0);
    expect(prefetch).toHaveBeenCalledOnce();
    // It failed, so it is forgotten; once it succeeds, the next intent within the window starts nothing.
    prefetch.mockImplementation(() => undefined);
    result.current?.handlersFor('file-1').onFocus({} as never);
    await vi.advanceTimersByTimeAsync(0);
    result.current?.handlersFor('file-1').onFocus({} as never);
    await vi.advanceTimersByTimeAsync(0);
    expect(prefetch).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenLastCalledWith('files', 'file-1', expect.any(Function));
  });

  it('without a prefetcher (isolated tests) the rows get no intent', () => {
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { readonly children: ReactNode }) =>
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(ServicesContext, { value: { api: {} } as AppServices }, children),
      );
    const { result } = renderHook(() => useRowIntent(id('chat'), vi.fn()), { wrapper });
    expect(result.current).toBeUndefined();
  });
});

describe('idle prefetch', () => {
  const entry = (name: string, navPriority: number): NavEntry => ({
    id: name,
    to: `/${name}`,
    icon: 'newChat',
    titleKey: 'shell.routes.chat',
    navPriority,
    end: false,
    secondary: false,
  });
  const ENTRIES = [entry('a', 10), entry('b', 50), entry('c', 40), entry('d', 40), entry('e', 5)];

  it('picks the highest navPriority tabs, ties in nav order', () => {
    expect(idleRoutes(ENTRIES, 3)).toEqual(['b', 'c', 'd']);
    expect(idleRoutes(ENTRIES, 0)).toEqual([]);
  });

  it('runs except on a save-data or 2G connection', () => {
    expect(idleAllowed(undefined)).toBe(true);
    expect(idleAllowed({ effectiveType: '4g' })).toBe(true);
    expect(idleAllowed({ effectiveType: '3g', saveData: false })).toBe(true);
    expect(idleAllowed({ saveData: true })).toBe(false);
    expect(idleAllowed({ effectiveType: '2g' })).toBe(false);
    expect(idleAllowed({ effectiveType: 'slow-2g' })).toBe(false);
  });

  async function run(options: { connection?: ConnectionInfo; current?: string; count?: number }) {
    const code = vi.fn();
    let idleCallback: (() => void) | undefined;
    const stop = startIdlePrefetch({
      prefetcher: { code },
      entries: ENTRIES,
      count: options.count ?? 2,
      connection: () => options.connection,
      current: () => (options.current === undefined ? undefined : id(options.current)),
      loaded: () => Promise.resolve(),
      idle: (callback) => {
        idleCallback = callback;
        return () => {
          idleCallback = undefined;
        };
      },
    });
    await settle();
    return { code, stop, fireIdle: () => idleCallback?.() };
  }

  it('after load and idle, prefetches the code of the top tabs other than the current one', async () => {
    const { code, fireIdle } = await run({ current: 'b' });
    expect(code).not.toHaveBeenCalled();
    fireIdle();
    expect(code).toHaveBeenCalledExactlyOnceWith(['c', 'd']);
  });

  it('skips a save-data or 2G connection', async () => {
    for (const connection of [{ saveData: true }, { effectiveType: '2g' }]) {
      const { code, fireIdle } = await run({ connection });
      fireIdle();
      expect(code).not.toHaveBeenCalled();
    }
  });

  it('stopping before idle prefetches nothing; a count of 0 never schedules', async () => {
    const stopped = await run({});
    stopped.stop();
    stopped.fireIdle();
    expect(stopped.code).not.toHaveBeenCalled();
    const off = await run({ count: 0 });
    off.fireIdle();
    expect(off.code).not.toHaveBeenCalled();
  });
});

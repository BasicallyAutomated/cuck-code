import { afterEach, describe, expect, it, vi } from 'vitest';
import { brand } from '../../../tests/fixtures/brands/reference.ts';
import { createWindow } from '../../../tools/vite-plugin-brand/test-dom.ts';
import {
  CSP_VIOLATION_LOG_KEY as COLLECTOR_KEY,
  CSP_VIOLATION_LOG_MAX,
  generateThemeBoot,
} from '../../../tools/vite-plugin-brand/theme-boot.ts';
import type { AppServices } from '../../app/services.ts';
import {
  CSP_VIOLATION_LOG_KEY,
  HANDSHAKE_TIMEOUT_MS,
  countCspViolations,
  formatAppReadyLine,
  reportAppReady,
  settle,
} from './app-ready.ts';

const { info } = vi.hoisted(() => ({ info: vi.fn<(message: string) => Promise<void>>() }));
vi.mock('@tauri-apps/plugin-log', () => ({ info }));

interface FakeServices {
  readonly services: AppServices;
  readonly log: ReturnType<typeof vi.fn>;
}

function fakeServices(api: Promise<void>, markdown: Promise<void>): FakeServices {
  const log = vi.fn();
  const services = { apiHandle: { ready: api }, markdown: { ready: markdown }, platform: { log } };
  return { services: services as unknown as AppServices, log };
}

function installCollector(entries: readonly unknown[]): void {
  Object.defineProperty(window, CSP_VIOLATION_LOG_KEY, { value: [...entries], configurable: true });
}

const never = new Promise<void>(() => undefined);

afterEach(() => {
  Reflect.deleteProperty(window, CSP_VIOLATION_LOG_KEY);
  info.mockReset();
  vi.useRealTimers();
});

describe('settle', () => {
  it('is ready when the handshake resolves and failed when it rejects', async () => {
    await expect(settle(Promise.resolve(), 1000)).resolves.toBe('ready');
    await expect(settle(Promise.reject(new Error('worker crashed')), 1000)).resolves.toBe('failed');
  });

  it('gives up after the timeout instead of hanging', async () => {
    vi.useFakeTimers();
    const state = settle(never, 500);
    await vi.advanceTimersByTimeAsync(500);
    await expect(state).resolves.toBe('failed');
  });
});

describe('countCspViolations', () => {
  it("counts theme-boot's log and reports a missing collector as null", () => {
    expect(countCspViolations({ [CSP_VIOLATION_LOG_KEY]: [{}, {}] })).toBe(2);
    expect(countCspViolations({ [CSP_VIOLATION_LOG_KEY]: [] })).toBe(0);
    expect(countCspViolations({})).toBeNull();
    expect(countCspViolations({ [CSP_VIOLATION_LOG_KEY]: 'not a log' })).toBeNull();
  });

  it('reads the property theme-boot writes', () => {
    expect(COLLECTOR_KEY).toBe(CSP_VIOLATION_LOG_KEY);
  });
});

/**
 * theme-boot's collector, end to end: the generated classic script runs in a jsdom window of its own (it
 * defines a permanent, non-configurable property, which must not leak into this file's global window), and
 * `securitypolicyviolation` events are dispatched the way an engine does. Every zero-violation gate (the
 * smoke line, the native specs) is only as good as this listener, so it is exercised here, not just named.
 */
describe("theme-boot's CSP violation collector", () => {
  interface CollectorWindow {
    readonly Event: typeof Event;
    readonly document: { dispatchEvent(event: Event): boolean };
    eval(code: string): unknown;
    close(): void;
  }

  const PAGE = '<!doctype html><html><head></head><body><div id="root"></div></body></html>';
  const opened: CollectorWindow[] = [];

  afterEach(() => {
    for (const dom of opened.splice(0)) dom.close();
  });

  async function boot(): Promise<CollectorWindow> {
    // test-dom types only the surface the brand tests use; the collector tests also dispatch events.
    const dom = (await createWindow(PAGE)) as unknown as CollectorWindow;
    opened.push(dom);
    dom.eval(generateThemeBoot(brand));
    return dom;
  }

  /** What an engine dispatches on the document (jsdom has no SecurityPolicyViolationEvent constructor). */
  function violate(dom: CollectorWindow, directive: string): void {
    const event = new dom.Event('securitypolicyviolation', { bubbles: true, composed: true });
    Object.defineProperties(event, {
      effectiveDirective: { value: directive },
      violatedDirective: { value: directive },
      disposition: { value: 'enforce' },
      blockedURI: { value: 'inline' },
    });
    dom.document.dispatchEvent(event);
  }

  it('starts empty and records each violation, content-free', async () => {
    const dom = await boot();
    expect(countCspViolations(dom)).toBe(0);
    violate(dom, 'style-src-attr');
    violate(dom, 'img-src');
    expect(countCspViolations(dom)).toBe(2);
    expect(Reflect.get(dom, CSP_VIOLATION_LOG_KEY)).toEqual([
      { directive: 'style-src-attr', disposition: 'enforce', blockedURI: 'inline' },
      { directive: 'img-src', disposition: 'enforce', blockedURI: 'inline' },
    ]);
  });

  it('saturates at its cap instead of growing without bound', async () => {
    const dom = await boot();
    for (let index = 0; index < CSP_VIOLATION_LOG_MAX + 5; index += 1) violate(dom, 'script-src-elem');
    expect(countCspViolations(dom)).toBe(CSP_VIOLATION_LOG_MAX);
  });

  it('cannot be replaced or removed by page code', async () => {
    const dom = await boot();
    violate(dom, 'style-src-attr');
    expect(Reflect.set(dom, CSP_VIOLATION_LOG_KEY, [])).toBe(false);
    expect(Reflect.deleteProperty(dom, CSP_VIOLATION_LOG_KEY)).toBe(false);
    expect(Reflect.defineProperty(dom, CSP_VIOLATION_LOG_KEY, { value: [] })).toBe(false);
    expect(countCspViolations(dom)).toBe(1);
  });
});

describe('formatAppReadyLine', () => {
  it('is one content-free line of key=value tokens', () => {
    expect(formatAppReadyLine({ build: 'abc1234', api: 'ready', markdown: 'failed', cspViolations: 3 })).toBe(
      'app-ready build=abc1234 api=ready markdown=failed csp_violations=3',
    );
    expect(formatAppReadyLine({ build: 'dev', api: 'ready', markdown: 'ready', cspViolations: null })).toBe(
      'app-ready build=dev api=ready markdown=ready csp_violations=unknown',
    );
  });
});

describe('reportAppReady', () => {
  it('logs exactly one line once both workers are ready', async () => {
    installCollector([]);
    info.mockResolvedValue(undefined);
    const { services } = fakeServices(Promise.resolve(), Promise.resolve());
    await reportAppReady(services);
    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith(`app-ready build=${__BUILD_ID__} api=ready markdown=ready csp_violations=0`);
  });

  it('reports failed workers and CSP violations instead of hiding them', async () => {
    installCollector([{ directive: 'style-src-attr' }]);
    info.mockResolvedValue(undefined);
    const { services } = fakeServices(Promise.reject(new Error('spawn failed')), Promise.resolve());
    await reportAppReady(services);
    expect(info).toHaveBeenCalledWith(`app-ready build=${__BUILD_ID__} api=failed markdown=ready csp_violations=1`);
  });

  it('still reports when a handshake never settles', async () => {
    vi.useFakeTimers();
    installCollector([]);
    info.mockResolvedValue(undefined);
    const { services } = fakeServices(Promise.resolve(), never);
    const done = reportAppReady(services);
    await vi.advanceTimersByTimeAsync(HANDSHAKE_TIMEOUT_MS);
    await done;
    expect(info).toHaveBeenCalledWith(`app-ready build=${__BUILD_ID__} api=ready markdown=failed csp_violations=0`);
  });

  it('reports csp_violations=unknown when the early collector is missing', async () => {
    info.mockResolvedValue(undefined);
    const { services } = fakeServices(Promise.resolve(), Promise.resolve());
    await reportAppReady(services);
    expect(info).toHaveBeenCalledWith(
      `app-ready build=${__BUILD_ID__} api=ready markdown=ready csp_violations=unknown`,
    );
  });

  it('a local-mode build adds engine=ready once its session check reached the engine', async () => {
    installCollector([]);
    info.mockResolvedValue(undefined);
    const { services } = fakeServices(Promise.resolve(), Promise.resolve());
    const getSession = vi.fn().mockResolvedValue({ user: { id: 'u' }, expiresAt: '2099-01-01T00:00:00.000Z' });
    await reportAppReady({ ...services, localEngine: 'connected', api: { getSession } } as unknown as AppServices);
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith(
      `app-ready build=${__BUILD_ID__} api=ready markdown=ready csp_violations=0 engine=ready`,
    );
  });

  it('reports engine=failed when the engine is unavailable, refuses, or answers no session', async () => {
    installCollector([]);
    info.mockResolvedValue(undefined);
    const { services } = fakeServices(Promise.resolve(), Promise.resolve());
    const line = `app-ready build=${__BUILD_ID__} api=ready markdown=ready csp_violations=0 engine=failed`;
    await reportAppReady({ ...services, localEngine: 'unavailable' } as unknown as AppServices);
    expect(info).toHaveBeenLastCalledWith(line);
    const refused = vi.fn().mockRejectedValue(new Error('unauthorized'));
    await reportAppReady({
      ...services,
      localEngine: 'connected',
      api: { getSession: refused },
    } as unknown as AppServices);
    expect(info).toHaveBeenLastCalledWith(line);
    const empty = vi.fn().mockResolvedValue(null);
    await reportAppReady({
      ...services,
      localEngine: 'connected',
      api: { getSession: empty },
    } as unknown as AppServices);
    expect(info).toHaveBeenLastCalledWith(line);
  });

  it('leaves engine= out of a build without a local engine', async () => {
    installCollector([]);
    info.mockResolvedValue(undefined);
    const { services } = fakeServices(Promise.resolve(), Promise.resolve());
    await reportAppReady({ ...services, localEngine: 'off' } as unknown as AppServices);
    expect(info).toHaveBeenCalledWith(`app-ready build=${__BUILD_ID__} api=ready markdown=ready csp_violations=0`);
  });

  it('never throws into startup when the log bridge fails', async () => {
    installCollector([]);
    info.mockRejectedValue(new Error('ipc down'));
    const { services, log } = fakeServices(Promise.resolve(), Promise.resolve());
    await expect(reportAppReady(services)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith('error', 'app-ready.unreported');
  });
});

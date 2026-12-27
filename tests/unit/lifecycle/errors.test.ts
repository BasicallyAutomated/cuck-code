/**
 * Error reporting (capability `lifecycle.errorReporting`): scrubbing, the reporter's dedupe / limits / breadcrumbs,
 * and the global handlers (window errors, rejections, worker crashes). The switch's read sites (main.tsx, the shell,
 * the route boundaries) are covered by ./errors-off.test.tsx and ./errors-boundary.test.tsx.
 */
import { describe, expect, it, vi } from 'vitest';
import { createErrorReporter, MAX_BREADCRUMBS, MAX_REPORTS } from '../../../src/app/lifecycle/errors/reporter.ts';
import { scrubMessage, scrubStack, scrubText } from '../../../src/app/lifecycle/errors/scrub.ts';
import { startErrorReporting } from '../../../src/app/lifecycle/errors/start.ts';
import { createManagedWorker } from '../../../src/workers/rpc/managed.ts';
import type { ErrorReport, Platform } from '../../../src/platform/types.ts';

function fakePlatform() {
  const reports: ErrorReport[] = [];
  const platform: Pick<Platform, 'kind' | 'os' | 'reportError'> = {
    kind: 'web',
    os: 'linux',
    reportError: (report) => reports.push(report),
  };
  return { platform, reports };
}

describe('scrubText', () => {
  it.each([
    ['mail robin.ashby@example.com failed', 'mail [email] failed'],
    ['GET https://api.example.com/v1/me?token=abc&q=secret#frag', 'GET https://api.example.com/v1/me?[query]'],
    ['Authorization: Bearer eyJhbGciOi.eyJzdWIi.sig', 'Authorization: Bearer [token]'],
    ['token=s3cr3t-value; next', 'token=[redacted]; next'],
    ['{"password": "hunter2"}', '{"password": "[redacted]"}'],
    ['at /home/robin/app/main.js:10:5', 'at /home/[user]/app/main.js:10:5'],
    ['C:\\Users\\Robin\\AppData', 'C:\\Users\\[user]\\AppData'],
    ['conversation 0192f3a4-5b6c-7d8e-9f01-23456789abcd missing', 'conversation [id] missing'],
    ['call +44 7700 900123 now', 'call [number] now'],
    ['key 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b', 'key [redacted]'],
  ])('%s', (input, expected) => {
    expect(scrubText(input)).toBe(expected);
  });

  it('keeps what makes an error useful', () => {
    expect(scrubText("TypeError: Cannot read properties of undefined (reading 'id') at line 42:7")).toBe(
      "TypeError: Cannot read properties of undefined (reading 'id') at line 42:7",
    );
  });

  it('caps the message and the stack', () => {
    expect(scrubMessage('x'.repeat(2_000)).length).toBeLessThanOrEqual(501);
    expect(scrubStack(Array.from({ length: 100 }, (_, i) => `at f${String(i)}`).join('\n'))?.split('\n')).toHaveLength(
      40,
    );
    expect(scrubStack('')).toBeNull();
  });
});

describe('createErrorReporter', () => {
  it('reports scrubbed errors with breadcrumbs and context', () => {
    const { platform, reports } = fakePlatform();
    const reporter = createErrorReporter({ platform, appVersion: '1.2.3', now: () => 0 });
    reporter.setRoute('chat');
    reporter.addBreadcrumb('action', 'send to sam@example.com');
    reporter.capture(new TypeError('no user robin@example.com'), 'uncaught');
    expect(reports).toHaveLength(1);
    const [report] = reports;
    expect(report).toMatchObject({
      source: 'uncaught',
      name: 'TypeError',
      message: 'no user [email]',
      fatal: false,
      context: { appVersion: '1.2.3', platform: 'web', os: 'linux', route: 'chat' },
    });
    expect(report?.breadcrumbs.map((crumb) => crumb.message)).toEqual(['chat', 'send to [email]']);
  });

  it('one report per error object, per repeat window, and per page load at most MAX_REPORTS', () => {
    const { platform, reports } = fakePlatform();
    let time = 0;
    const reporter = createErrorReporter({ platform, now: () => time });
    const error = new Error('once');
    reporter.capture(error, 'render');
    reporter.capture(error, 'render', { fatal: true });
    reporter.capture(new Error('once'), 'render');
    expect(reports).toHaveLength(1);
    time += 10_000;
    reporter.capture(new Error('once'), 'render');
    expect(reports).toHaveLength(2);
    for (let index = 0; index < MAX_REPORTS * 2; index += 1)
      reporter.capture(new Error(`e${String(index)}`), 'uncaught');
    expect(reports).toHaveLength(MAX_REPORTS);
  });

  it('keeps the newest breadcrumbs only, and never throws', () => {
    const reports: ErrorReport[] = [];
    const reporter = createErrorReporter({
      platform: {
        kind: 'tauri',
        os: 'macos',
        reportError: (report) => {
          reports.push(report);
          throw new Error('sink down');
        },
      },
    });
    for (let index = 0; index < MAX_BREADCRUMBS + 5; index += 1) reporter.addBreadcrumb('log', `step ${String(index)}`);
    expect(() => {
      reporter.capture('a string', 'unhandledrejection');
    }).not.toThrow();
    expect(reports[0]?.breadcrumbs).toHaveLength(MAX_BREADCRUMBS);
    expect(reports[0]?.breadcrumbs[0]?.message).toBe('step 5');
    expect(reports[0]?.name).toBe('Error');
  });
});

describe('startErrorReporting', () => {
  it('reports window errors, unhandled rejections and worker crashes until stopped', async () => {
    const { platform, reports } = fakePlatform();
    const target = new EventTarget();
    const { stop } = startErrorReporting(platform, target as unknown as Window);
    const boom = new RangeError('boom');
    target.dispatchEvent(Object.assign(new Event('error'), { error: boom, message: 'boom' }));
    target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('rejected') }));
    // A resource load failure (no error, no message) is not reported.
    target.dispatchEvent(Object.assign(new Event('error'), { error: undefined, message: '' }));

    const listeners = new Map<string, (event: Event) => void>();
    const worker = createManagedWorker({
      name: 'test',
      spawn: () => ({
        postMessage: () => undefined,
        terminate: () => undefined,
        addEventListener: (type: string, listener: (event: Event) => void) => listeners.set(type, listener),
        removeEventListener: () => undefined,
        start: () => undefined,
      }),
      init: () => ({ init: {} }),
      maxRespawns: 0,
      log: () => undefined,
    } as unknown as Parameters<typeof createManagedWorker>[0]);
    worker.ready.catch(() => undefined);
    listeners.get('error')?.(new Event('error'));
    await vi.waitFor(() => {
      expect(reports.map((report) => report.source)).toEqual(['uncaught', 'unhandledrejection', 'worker']);
    });
    expect(reports[0]?.name).toBe('RangeError');
    expect(reports[2]).toMatchObject({ name: 'WorkerCrash', message: 'test worker crashed: error' });

    stop();
    worker.dispose();
    target.dispatchEvent(Object.assign(new Event('error'), { error: new Error('after stop'), message: 'x' }));
    expect(reports).toHaveLength(3);
  });
});

describe('native panics (desktop)', () => {
  it('reports the panics the shell left on the window, then each new one, as fatal RustPanic', async () => {
    // A fresh module graph: the app's reporter is one per page load, and this page is a desktop one.
    vi.resetModules();
    const { startErrorReporting: start } = await import('../../../src/app/lifecycle/errors/start.ts');
    const reports: ErrorReport[] = [];
    const target = new EventTarget();
    const holder: Record<string, unknown> = {
      __APP_NATIVE_PANICS__: [
        { message: 'index out of bounds for robin@example.com', location: 'src/lib.rs:10', thread: 'main', at: 1 },
        'junk',
      ],
    };
    const { stop } = start(
      { kind: 'tauri', os: 'linux', reportError: (report) => reports.push(report) },
      target as unknown as Window,
      holder,
    );
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      source: 'native',
      name: 'RustPanic',
      message: 'index out of bounds for [email]',
      fatal: true,
      stack: 'RustPanic: index out of bounds for [email]\n    at src/lib.rs:10',
    });
    expect(holder['__APP_NATIVE_PANICS__']).toEqual([]);
    holder['__APP_NATIVE_PANICS__'] = [{ message: 'second', location: 'src/x.rs:1' }];
    target.dispatchEvent(new Event('app-native-panic'));
    expect(reports.map((report) => report.message)).toEqual(['index out of bounds for [email]', 'second']);
    stop();
  });
});

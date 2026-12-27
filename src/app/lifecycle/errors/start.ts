/**
 * Starts error reporting (capability `lifecycle.errorReporting`, read by the callers): the window's uncaught errors
 * and unhandled rejections, every managed worker's crashes, and (desktop) a panic of the native shell on the last
 * run. React's render errors come through `rootErrorOptions` (main.tsx's createRoot) and the route error boundaries
 * (src/app/shell/RouteErrorBoundary.tsx); breadcrumbs of navigation through `ErrorReportingRoute`.
 */
import type { RootOptions } from 'react-dom/client';
import { useEffect } from 'react';
import type { Platform } from '../../../platform/types.ts';
import { onWorkerCrash } from '../../../workers/rpc/managed.ts';
import { useCurrentPage } from '../../shell/route-handle.ts';
import { useServices } from '../../services.ts';
import { currentErrorReporter, getErrorReporter, type ErrorReporter } from './reporter.ts';

type ReporterPlatform = Pick<Platform, 'kind' | 'os' | 'reportError'>;

interface ErrorTarget {
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
  addEventListener(type: 'unhandledrejection', listener: (event: PromiseRejectionEvent) => void): void;
  addEventListener(type: typeof NATIVE_PANIC_EVENT, listener: () => void): void;
  removeEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
  removeEventListener(type: 'unhandledrejection', listener: (event: PromiseRejectionEvent) => void): void;
  removeEventListener(type: typeof NATIVE_PANIC_EVENT, listener: () => void): void;
}

/**
 * Where the desktop shell hands over Rust panics (src-tauri/src/panic_report.rs): an array on the window, appended
 * to by an evaluated script (the previous run's panic once the page loads, a live one at once), then this event.
 */
export const NATIVE_PANICS_GLOBAL = '__APP_NATIVE_PANICS__';
export const NATIVE_PANIC_EVENT = 'app-native-panic';

interface NativePanic {
  readonly message: string;
  readonly location: string;
}

function isNativePanic(value: unknown): value is NativePanic {
  return (
    typeof value === 'object' &&
    value !== null &&
    'message' in value &&
    typeof value.message === 'string' &&
    'location' in value &&
    typeof value.location === 'string'
  );
}

/** Machine strings of a RustPanic's name and its one stack frame (V8's `    at <where>` shape). */
const RUST_PANIC = 'RustPanic';
const STACK_FRAME = '    at ';

/** A Rust panic as an error: its message, and where it happened as its only stack frame. */
class RustPanic extends Error {
  constructor(panic: NativePanic) {
    super(panic.message);
    this.name = RUST_PANIC;
    this.stack = [`${RUST_PANIC}: ${panic.message}`, `${STACK_FRAME}${panic.location}`].join('\n');
  }
}

/** Reports (and clears) the panics the shell left on the window. */
function drainNativePanics(reporter: ErrorReporter, holder: Record<string, unknown>): void {
  const waiting = holder[NATIVE_PANICS_GLOBAL];
  holder[NATIVE_PANICS_GLOBAL] = [];
  if (!Array.isArray(waiting)) return;
  for (const panic of waiting) {
    if (isNativePanic(panic)) reporter.capture(new RustPanic(panic), 'native', { fatal: true });
  }
}

/** A crashed worker as an error (its own exception stays in the worker; what is known is which and why). */
class WorkerCrash extends Error {
  constructor(worker: string, reason: string) {
    super(`${worker} worker crashed: ${reason}`);
    this.name = 'WorkerCrash';
  }
}

/** Installs the handlers; returns the reporter and the uninstall (tests). */
export function startErrorReporting(
  platform: ReporterPlatform,
  target: ErrorTarget = window,
  holder: Record<string, unknown> = window as unknown as Record<string, unknown>,
): { readonly reporter: ErrorReporter; readonly stop: () => void } {
  const reporter = getErrorReporter(platform);
  const onError = (event: ErrorEvent): void => {
    // A resource that failed to load is not an exception (and has no `error`); scripts that fail cross-origin
    // report "Script error." with nothing else: neither is actionable.
    if (event.error === undefined && event.message === '') return;
    reporter.capture(event.error ?? event.message, 'uncaught');
  };
  const onRejection = (event: PromiseRejectionEvent): void => {
    reporter.capture(event.reason, 'unhandledrejection');
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  const offWorkers = onWorkerCrash((name, reason) => {
    reporter.capture(new WorkerCrash(name, reason.kind), 'worker');
  });
  const native = platform.kind === 'tauri';
  const onNativePanic = (): void => {
    drainNativePanics(reporter, holder);
  };
  if (native) {
    target.addEventListener(NATIVE_PANIC_EVENT, onNativePanic);
    drainNativePanics(reporter, holder);
  }
  return {
    reporter,
    stop: () => {
      target.removeEventListener('error', onError);
      target.removeEventListener('unhandledrejection', onRejection);
      if (native) target.removeEventListener(NATIVE_PANIC_EVENT, onNativePanic);
      offWorkers();
    },
  };
}

/** createRoot's error hooks: render errors React caught in a boundary, and those nothing caught (fatal). */
export function rootErrorOptions(platform: ReporterPlatform): RootOptions {
  const reporter = getErrorReporter(platform);
  return {
    onCaughtError: (error) => {
      reporter.capture(error, 'render');
    },
    onUncaughtError: (error) => {
      reporter.capture(error, 'render', { fatal: true });
    },
  };
}

/** Mounted once in the shell: the page on screen goes into the reports' context and breadcrumbs. */
export function ErrorReportingRoute() {
  const page = useCurrentPage();
  const { platform } = useServices();
  const pageId = page?.pageId ?? null;
  useEffect(() => {
    getErrorReporter(platform).setRoute(pageId);
  }, [platform, pageId]);
  return null;
}

/** For the route error boundaries: reports a render or loader error when reporting has started. */
export function reportRouteError(error: unknown, fatal: boolean): void {
  currentErrorReporter()?.capture(error, 'render', { fatal });
}

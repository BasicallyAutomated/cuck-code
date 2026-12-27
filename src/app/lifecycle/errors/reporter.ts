/**
 * The error reporter (capability `lifecycle.errorReporting`): turns anything thrown into a scrubbed ErrorReport with
 * the latest breadcrumbs and the app's context, and hands it to `Platform.reportError`. One per app
 * (`getErrorReporter`), shared by the global handlers, the error boundaries and the worker hook.
 *
 *  - Once per error object (React and a route boundary may both see one render error), and the same name + message
 *    at most once every few seconds (an error thrown in a loop is one report).
 *  - At most `MAX_REPORTS` per page load: a broken app must not flood the sink.
 *  - Never throws: reporting an error must not cause one.
 */
import type { Breadcrumb, ErrorReport, ErrorSource, Platform } from '../../../platform/types.ts';
import { scrubMessage, scrubStack, scrubText } from './scrub.ts';

export const MAX_BREADCRUMBS = 30;
export const MAX_REPORTS = 25;
export const REPEAT_WINDOW_MS = 5_000;

export interface CaptureOptions {
  readonly fatal?: boolean;
}

export interface ErrorReporter {
  /** Reports `error` (anything thrown or rejected) as coming from `source`. */
  capture(error: unknown, source: ErrorSource, options?: CaptureOptions): void;
  /** Remembers something that happened, for the next reports (scrubbed; the oldest are dropped). */
  addBreadcrumb(category: Breadcrumb['category'], message: string): void;
  /** The page on screen (its id, never its URL), for the reports' context. */
  setRoute(route: string | null): void;
  /**
   * The last reports this page load sent (newest first, at most `RECENT_ERRORS`), scrubbed like the reports: what
   * "Send feedback › Include diagnostics" offers to attach (src/app/help/diagnostics.ts).
   */
  recentErrors(): readonly RecentError[];
  /** The page on screen, as last set. */
  currentRoute(): string | null;
}

/** One error the reporter sent, as feedback diagnostics may include it (no stack, no breadcrumbs). */
export interface RecentError {
  readonly name: string;
  readonly message: string;
  readonly source: ErrorSource;
  readonly at: string;
}

/** How many sent reports `recentErrors()` keeps. */
export const RECENT_ERRORS = 10;

export interface ReporterOptions {
  readonly platform: Pick<Platform, 'kind' | 'os' | 'reportError'>;
  readonly appVersion?: string;
  readonly now?: () => number;
}

/** Report names for what was thrown when it is not an Error (machine strings, never shown). */
const THROWN = { error: Error.name, nonError: 'non-error' } as const;

function describe(error: unknown): { name: string; message: string; stack: string | null } {
  if (error instanceof Error) {
    return { name: error.name || THROWN.error, message: error.message, stack: error.stack ?? null };
  }
  if (typeof error === 'string') return { name: THROWN.error, message: error, stack: null };
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return { name: THROWN.nonError, message: error.message, stack: null };
  }
  return { name: THROWN.nonError, message: typeof error, stack: null };
}

export function createErrorReporter(options: ReporterOptions): ErrorReporter {
  const { platform } = options;
  const appVersion = options.appVersion ?? __APP_VERSION__;
  const now = options.now ?? Date.now;
  const breadcrumbs: Breadcrumb[] = [];
  const seenObjects = new WeakSet<object>();
  const lastSeen = new Map<string, number>();
  let route: string | null = null;
  let sent = 0;
  const recent: RecentError[] = [];

  return {
    capture(error, source, captureOptions = {}) {
      try {
        if (typeof error === 'object' && error !== null) {
          if (seenObjects.has(error)) return;
          seenObjects.add(error);
        }
        if (sent >= MAX_REPORTS) return;
        const described = describe(error);
        const message = scrubMessage(described.message);
        const key = `${source}|${described.name}|${message}`;
        const at = now();
        const previous = lastSeen.get(key);
        if (previous !== undefined && at - previous < REPEAT_WINDOW_MS) return;
        lastSeen.set(key, at);
        sent += 1;
        const report: ErrorReport = {
          source,
          name: scrubText(described.name),
          message,
          stack: scrubStack(described.stack),
          fatal: captureOptions.fatal ?? false,
          breadcrumbs: [...breadcrumbs],
          context: { appVersion, platform: platform.kind, os: platform.os, route },
          at: new Date(at).toISOString(),
        };
        recent.unshift({ name: report.name, message: report.message, source, at: report.at });
        if (recent.length > RECENT_ERRORS) recent.length = RECENT_ERRORS;
        platform.reportError(report);
      } catch {
        // Reporting must never throw into the code that failed.
      }
    },
    addBreadcrumb(category, message) {
      breadcrumbs.push({ at: new Date(now()).toISOString(), category, message: scrubMessage(message) });
      if (breadcrumbs.length > MAX_BREADCRUMBS) breadcrumbs.splice(0, breadcrumbs.length - MAX_BREADCRUMBS);
    },
    setRoute(next) {
      if (next === route) return;
      route = next;
      if (next !== null) this.addBreadcrumb('navigation', next);
    },
    recentErrors: () => [...recent],
    currentRoute: () => route,
  };
}

let appReporter: ErrorReporter | null = null;

/** The app's reporter, created on first use over `platform`. */
export function getErrorReporter(platform: ReporterOptions['platform']): ErrorReporter {
  appReporter ??= createErrorReporter({ platform });
  return appReporter;
}

/** The app's reporter when error reporting has started, else null (boundaries rendered before startup, tests). */
export function currentErrorReporter(): ErrorReporter | null {
  return appReporter;
}

/**
 * Types for the dev/e2e instrumentation surface (`window.__app`). Pure types with no runtime and no
 * build-time globals, so Playwright specs (tsconfig.e2e) can import them alongside the app.
 *
 * Every member is registered by the slice that owns the data via `registerDevApi()` from ./probes.ts
 * and only exists in builds with `__DEV_SURFACES__` (vite dev, `--mode e2e`). Values must stay
 * structured-clone/JSON friendly: Playwright returns them from `page.evaluate()`.
 */
import type { CallMedia, Presence } from '../api/contract/index.ts';
import type { RequestLogEntry } from '../api/protocol.ts';
import type { MarkdownClient } from '../app/markdown/api.ts';
import type { MarkdownStats } from '../workers/markdown/protocol.ts';

/** Commits counted by `useRenderProbe(id)`. A remount under the same id counts as another mount. */
export interface RenderCount {
  readonly mounts: number;
  readonly updates: number;
}

export type RenderCounts = Readonly<Record<string, RenderCount>>;

/** One `securitypolicyviolation` event, reduced to the fields that identify the offending resource. */
export interface CspViolation {
  /** `effectiveDirective` (e.g. `style-src-attr`), the most precise directive name. */
  readonly directive: string;
  readonly blockedURI: string;
  readonly sourceFile: string;
  readonly lineNumber: number;
  readonly columnNumber: number;
  /** First 40 characters of the blocked inline content (browser-provided, may be empty). */
  readonly sample: string;
  readonly disposition: 'enforce' | 'report';
}

export interface MarkdownDevStats {
  /** Main-thread counters (`MarkdownClient.stats()`): parse requests sent and conversions per row key. */
  readonly client: ReturnType<MarkdownClient['stats']>;
  /** Worker-side counters; null in plain-text mode (worker failed or circuit breaker open). */
  readonly worker: MarkdownStats | null;
}

/** Everything the dev/e2e builds expose on `window.__app`. Registered piecemeal, hence `Partial` there. */
export interface DevApi {
  /** api.worker request log (S2): laziness and paging assertions ("unopened conversations never fetched"). */
  requestLog(): Promise<readonly RequestLogEntry[]>;
  /** Markdown pipeline counters (S3): "0 re-parse requests on scroll-back". */
  markdownStats(): Promise<MarkdownDevStats>;
  /** Snapshot of `useRenderProbe` counters (registered by ./probes.ts itself). */
  renderCounts(): RenderCounts;
  resetRenderCounts(): void;
  /** Seeds the mock backend with `count` generated messages for one conversation (S2; 50/1k/10k perf runs). */
  preloadMessages(conversationId: string, count: number): Promise<void>;
  /**
   * Mock mode: someone else types, then sends a message — in `conversationId`, or (null/absent) in the mock
   * `direct` conversation, which appears in the list on first use. Events reach `ApiClient.subscribe`
   * listeners while the realtime connection is open.
   */
  simulateIncoming(conversationId?: string | null): Promise<void>;
  /**
   * Mock mode: someone's presence changes and a realtime `presence` event announces it — `personId` (default:
   * the mock direct conversation's person) to `presence` (default: the next state after their last simulated
   * one). Later directory reads report it too.
   */
  simulatePresence(personId?: string | null, presence?: Presence | null): Promise<void>;
  /**
   * Mock mode: someone calls the user — in `conversationId`, or (null/absent) from the mock `direct` conversation's
   * person — with `media` (default `video`). It rings (`call.ringing`) until answered, declined or missed.
   */
  simulateCall(conversationId?: string | null, media?: CallMedia): Promise<void>;
  /**
   * Mock mode: the connection goes down (`false`: realtime `reconnecting`, every request fails with `network`) or
   * comes back (`true`: `open`, then `realtime.resync`). The messenger outbox and offline banner react to it.
   */
  simulateConnection(online: boolean): Promise<void>;
  /** CSP violations seen by the document since load (registered by ./probes.ts itself). */
  cspViolations(): readonly CspViolation[];
  /**
   * The platform adapter's resolved `modKey` (S5), so e2e shortcut helpers press exactly what the app
   * listens for under device emulation. When absent, the helpers run the app's own detector
   * (src/lib/platform-detect.ts) on the page, which matches only an adapter that uses it unchanged.
   */
  modKey(): 'meta' | 'ctrl';
  /** Every prefetch that has settled so far (intent and idle; src/app/prefetch), oldest first. */
  prefetchLog(): readonly PrefetchLogEntry[];
  /** The latest product events `track()` sent (after consent; src/app/analytics), newest first, by name. */
  analyticsEvents(): readonly string[];
}

/** One settled prefetch (src/app/prefetch): a route's code, its feature's data, or a record a row opens. */
export interface PrefetchLogEntry {
  readonly kind: 'code' | 'data' | 'record';
  readonly route: string;
  readonly outcome: 'ok' | 'failed';
}

export type DevApiName = keyof DevApi;

declare global {
  interface Window {
    /** Dev/e2e instrumentation; absent in production builds. */
    __app?: Partial<DevApi>;
  }
}

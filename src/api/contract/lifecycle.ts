/**
 * App lifecycle (capability `lifecycle.statusChecks`): what the service says about itself and about the clients it
 * still serves. The app asks at start and every few minutes (`GET /v1/status`, anonymous: it must answer even when
 * sign-in is broken), then shows the "Update required" screen when its own version is below the minimum for its
 * platform, or a banner while the service is in maintenance or degraded.
 *
 * The answer carries no text for the UI: the screen and the banners come from the copy catalog (any locale), and
 * links are data (`statusUrl`, `updateUrl`), opened outside the app.
 */
import type { IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** `ok`; `degraded`: working, slowly or partly; `maintenance`: planned work, things may fail until `until`. */
export type ServiceState = 'ok' | 'degraded' | 'maintenance';

/** Which build asks: the web app, the desktop app (Tauri), or a mobile app. Minimum versions are per platform. */
export type ClientPlatform = 'web' | 'desktop' | 'android' | 'ios';

export interface ServiceStatusQuery {
  readonly platform: ClientPlatform;
  /** The app's own version (`x.y.z`, as in package.json). */
  readonly version: string;
}

export interface ServiceStatus {
  readonly state: ServiceState;
  /**
   * The oldest version (`x.y.z`, semver order) the server still serves for the asking platform; null when any
   * version will do. A client below it shows only the "Update required" screen.
   */
  readonly minClientVersion: string | null;
  /** The newest released version for that platform (informational: the app may mention it); null when unknown. */
  readonly latestVersion: string | null;
  /** Maintenance: when it is expected to end; null when unknown (or not in maintenance). */
  readonly until: IsoTimestamp | null;
  /** A public status page (`https:`), shown as a link in the banner; null for none. */
  readonly statusUrl: string | null;
  /**
   * Where users get the new version (a store page or a download page, `https:`); null: the platform's own way (the
   * web app reloads, the desktop app's updater when it is on).
   */
  readonly updateUrl: string | null;
}

// @gen:types

export const lifecycleApi = defineApi({
  endpoints: {
    getServiceStatus: endpoint.get('/v1/status').query<ServiceStatusQuery>().anonymous().returns<ServiceStatus>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The service's state and the minimum version it serves for `query.platform`. */
    getServiceStatus: (query: ServiceStatusQuery, options?: RequestOptions) =>
      request('getServiceStatus', { query }, options),
    // @gen:client
  }),
});

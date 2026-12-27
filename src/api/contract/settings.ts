import type { IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/**
 * Server-side user settings (placeholder sections). Theme and zoom are deliberately NOT here:
 * they are device-local preferences read synchronously before first paint (see config/storage-keys.ts).
 */
export interface Settings {
  readonly general: {
    readonly sendOnEnter: boolean;
    readonly showTimestamps: boolean;
    readonly compactMessages: boolean;
  };
  readonly notifications: {
    readonly desktop: boolean;
    readonly sound: boolean;
  };
  readonly dataPrivacy: {
    readonly saveHistory: boolean;
    readonly shareUsageData: boolean;
  };
  /**
   * Where the person is (2026-12-12): their IANA time zone (`America/Chicago`), or '' until the page sets it from the browser's. The
   * agents are told it and Claude Code runs in it; the app's own notes give times in it.
   */
  readonly region: {
    readonly timeZone: string;
  };
  readonly updatedAt: IsoTimestamp;
}

/** PATCH body: any subset of any section. */
export type SettingsPatch = {
  readonly [S in keyof Omit<Settings, 'updatedAt'>]?: Partial<Settings[S]>;
};

export const settingsApi = defineApi({
  endpoints: {
    getSettings: endpoint.get('/v1/settings').returns<Settings>(),
    /** Answers the full, updated settings. */
    updateSettings: endpoint.patch('/v1/settings').body<SettingsPatch>().returns<Settings>(),
  },
  client: ({ request }) => ({
    getSettings: (options?: RequestOptions) => request('getSettings', {}, options),
    updateSettings: (patch: SettingsPatch, options?: RequestOptions) =>
      request('updateSettings', { body: patch }, options),
  }),
});

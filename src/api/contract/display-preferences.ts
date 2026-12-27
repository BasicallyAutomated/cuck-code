/**
 * The person's look-and-feel choices, kept with their account (capability `personalize.sync`;
 * src/app/personalize/sync.ts): the theme and the accessibility settings, so they follow the person to every device.
 * The device keeps its own copy for the pre-paint start (config/personalize.ts); the server's answer wins when it is
 * newer.
 *
 * Every field always has a value: a new account answers the defaults with `updatedAt: null`.
 */
import type { IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export interface DisplayChoices {
  /** `default` or a selectable theme's id (the brand's `personalization.themes`); unknown ids mean `default`. */
  readonly theme: string;
  readonly motion: 'system' | 'reduce' | 'full';
  readonly contrast: 'system' | 'more' | 'standard';
  /** A text-size step id (config/personalize.ts › TEXT_SIZES); unknown ids mean `default`. */
  readonly textSize: string;
  readonly font: 'brand' | 'reading';
  readonly underlineLinks: boolean;
  readonly focusEmphasis: boolean;
  /** The naming style (A1.14): `default` follows the brand pack's, else the person's pick of `cuck` or `standard`. */
  readonly namingStyle: 'default' | 'cuck' | 'standard';
}

export interface DisplayPreferences extends DisplayChoices {
  /** When they last changed on any device; null: never (the defaults). */
  readonly updatedAt: IsoTimestamp | null;
}

/** PATCH body: any subset of the choices. */
export type DisplayPreferencesPatch = Partial<DisplayChoices>;

// @gen:types

export const displayPreferencesApi = defineApi({
  endpoints: {
    getDisplayPreferences: endpoint.get('/v1/settings/display').returns<DisplayPreferences>(),
    /** Answers the full, updated record. */
    updateDisplayPreferences: endpoint
      .patch('/v1/settings/display')
      .body<DisplayPreferencesPatch>()
      .returns<DisplayPreferences>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getDisplayPreferences: (options?: RequestOptions) => request('getDisplayPreferences', {}, options),
    updateDisplayPreferences: (patch: DisplayPreferencesPatch, options?: RequestOptions) =>
      request('updateDisplayPreferences', { body: patch }, options),
    // @gen:client
  }),
});

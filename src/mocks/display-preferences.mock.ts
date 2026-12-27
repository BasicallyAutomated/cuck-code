/**
 * Stub data for the person's look-and-feel choices (GET/PATCH /v1/settings/display). ALL display-preferences
 * mock data lives here. `empty` = a new account (the defaults, never changed); `populated` = the same defaults, saved
 * once, so the mock app looks as it ships until someone changes something.
 */
import type { DisplayPreferencesPatch, DisplayPreferences } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const DEFAULTS: DisplayPreferences = {
  theme: 'default',
  motion: 'system',
  contrast: 'system',
  textSize: 'default',
  font: 'brand',
  underlineLinks: false,
  focusEmphasis: false,
  namingStyle: 'default',
  updatedAt: null,
};

const SAVED: DisplayPreferences = {
  ...DEFAULTS,
  updatedAt: new Date(MOCK_EPOCH_MS - 7 * 24 * 60 * 60_000).toISOString(),
};

export const displayPreferencesMock = {
  populated: SAVED,
  empty: DEFAULTS,
  error: apiError('unavailable', 'Settings service unavailable.', 'mock-req-get-display-preferences', true),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<DisplayPreferences>;

/** A representative PATCH (tests apply it and compare with `updateDisplayPreferencesMutation.success`). */
export const SAMPLE_DISPLAY_PREFERENCES_PATCH = {
  textSize: 'larger',
  underlineLinks: true,
} satisfies DisplayPreferencesPatch;

export const updateDisplayPreferencesMutation = {
  success: { ...SAVED, ...SAMPLE_DISPLAY_PREFERENCES_PATCH, updatedAt: new Date(MOCK_EPOCH_MS).toISOString() },
  error: apiError('validation', 'A choice was rejected.', 'mock-req-update-display-preferences', false),
} satisfies MockMutationVariants<DisplayPreferences>;

export function createDisplayPreferencesMocks() {
  return {
    getDisplayPreferences: displayPreferencesMock,
    updateDisplayPreferences: updateDisplayPreferencesMutation,
    // @gen:mock-variants
  };
}

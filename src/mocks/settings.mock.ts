/**
 * Stub data for /settings (server-side settings only; theme and zoom are device-local, see
 * config/storage-keys.ts). `empty` = the server defaults a brand-new account gets. ALL settings mock
 * data lives here.
 */
import type { Settings, SettingsPatch } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

/** What the server returns for an account that never changed anything. */
export const SERVER_DEFAULT_SETTINGS: Settings = {
  general: { sendOnEnter: true, showTimestamps: false, compactMessages: false },
  notifications: { desktop: false, sound: false },
  dataPrivacy: { saveHistory: true, shareUsageData: false },
  region: { timeZone: '' },
  updatedAt: new Date(MOCK_EPOCH_MS - 120 * 24 * 60 * 60_000).toISOString(),
};

const POPULATED: Settings = {
  general: { sendOnEnter: true, showTimestamps: true, compactMessages: false },
  notifications: { desktop: true, sound: false },
  dataPrivacy: { saveHistory: true, shareUsageData: true },
  region: { timeZone: '' },
  updatedAt: new Date(MOCK_EPOCH_MS - 3 * 24 * 60 * 60_000).toISOString(),
};

export const settingsMock = {
  populated: POPULATED,
  empty: SERVER_DEFAULT_SETTINGS,
  error: apiError('timeout', 'Settings service timed out.', 'mock-req-get-settings', true),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<Settings>;

/** A representative PATCH (tests apply it and compare with `updateSettingsMutation.success`). */
export const SAMPLE_SETTINGS_PATCH = {
  general: { compactMessages: true },
  notifications: { sound: true },
} satisfies SettingsPatch;

export const updateSettingsMutation = {
  /** `populated` with SAMPLE_SETTINGS_PATCH merged in (`updatedAt` is set by the server on save). */
  success: {
    ...POPULATED,
    general: { ...POPULATED.general, ...SAMPLE_SETTINGS_PATCH.general },
    notifications: { ...POPULATED.notifications, ...SAMPLE_SETTINGS_PATCH.notifications },
    updatedAt: new Date(MOCK_EPOCH_MS).toISOString(),
  },
  error: apiError('validation', 'One or more settings values were rejected.', 'mock-req-update-settings', false),
} satisfies MockMutationVariants<Settings>;

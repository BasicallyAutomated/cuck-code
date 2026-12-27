/** What one app may hold, enforced by the server (`rate_limited` with a quota message past it). */
export const APP_QUOTAS = {
  /** Records in one collection. */
  recordsPerCollection: 500,
  /** Bytes of all an app's data (records and storage values, as JSON). */
  dataBytes: 256 * 1024,
  /** Keys of a code app's storage. */
  storageKeys: 100,
  /** Characters of one storage value. */
  storageValue: 8 * 1024,
} as const;

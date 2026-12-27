/** The connection the prefetch rules read (save-data, 2G). */
import type { ConnectionInfo } from './prefetcher.ts';

/** `navigator.connection` where the engine has it (Chromium), else undefined. */
export function browserConnection(): ConnectionInfo | undefined {
  return (navigator as { readonly connection?: ConnectionInfo }).connection;
}

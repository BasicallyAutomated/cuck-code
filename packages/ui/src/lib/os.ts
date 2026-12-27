/**
 * The host OS for display decisions (Kbd glyph style, aria-keyshortcuts). Uses the same detector as the
 * platform adapters (src/lib/platform-detect.ts), so the library never needs the app's service container
 * and agrees with the shortcut registry about what `Mod` means.
 */
import { detectPlatform } from './platform-detect.ts';
import type { OsName } from './platform-types.ts';

let cached: OsName | undefined;

export function currentOs(): OsName {
  cached ??= detectPlatform().os;
  return cached;
}

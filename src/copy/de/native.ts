/** German: src/copy/en/native.ts translated (same keys). */
import type { native as source } from '../en/native.ts';
import type { Translation } from '../types.ts';

export const native = {
  microphoneUsage: '{appName} verwendet das Mikrofon, um die Sprachnachrichten aufzunehmen, die Sie senden.',
} as const satisfies Translation<typeof source>;

/** German: src/copy/en/states.ts translated (same keys). */
import type { states as source } from '../en/states.ts';
import type { Translation } from '../types.ts';

export const states = {
  loading: 'Wird geladen…',
  loadingSection: '{section} wird geladen',
  empty: 'Hier ist noch nichts',
} as const satisfies Translation<typeof source>;

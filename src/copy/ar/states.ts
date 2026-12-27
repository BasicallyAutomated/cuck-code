/** Arabic: src/copy/en/states.ts translated (same keys). */
import type { states as source } from '../en/states.ts';
import type { Translation } from '../types.ts';

export const states = {
  loading: 'جارٍ التحميل…',
  loadingSection: 'جارٍ تحميل {section}',
  empty: 'لا يوجد شيء هنا بعد',
} as const satisfies Translation<typeof source>;

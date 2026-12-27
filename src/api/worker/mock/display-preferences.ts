/**
 * Display preferences' mock fragment: one in-memory record per backend (a signed-in person's), PATCHed field by field.
 * A field the contract does not know, or a value of the wrong kind, is a `validation` error (the real server's
 * zod schema refuses the same).
 */
import type { DisplayPreferencesPatch, DisplayPreferences, displayPreferencesApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature } from './context.ts';

/** `current` with `patch` applied, or undefined when the patch names an unknown field or a value of another kind. */
export function mergeDisplayPreferences(
  current: DisplayPreferences,
  patch: DisplayPreferencesPatch,
  updatedAt: string,
): DisplayPreferences | undefined {
  const { updatedAt: _previous, ...choices } = current;
  const next: Record<string, unknown> = { ...choices };
  for (const [field, value] of Object.entries(patch as Readonly<Record<string, unknown>>)) {
    // Own keys of the choices only (never `updatedAt`): a structured-cloned patch may carry `__proto__` as data.
    if (!Object.hasOwn(choices, field)) return undefined;
    if (typeof next[field] !== typeof value) return undefined;
    next[field] = value;
  }
  return { ...(next as unknown as DisplayPreferences), updatedAt };
}

export const createDisplayPreferencesMock: MockFeature<typeof displayPreferencesApi> = (mock) => {
  const variants = mock.data.endpoints.getDisplayPreferences;
  const seededEmpty = mock.scenario.seedsEmpty('getDisplayPreferences');
  let record = seededEmpty ? variants.empty : variants.populated;
  return {
    getDisplayPreferences: (_params, ctx) =>
      mock.query('getDisplayPreferences', undefined, null, ctx, variants, (mode) =>
        mode === 'empty' && !seededEmpty ? variants.empty : record,
      ),
    updateDisplayPreferences: ({ body: patch }, ctx) =>
      // Field names only: the choices themselves are never logged.
      mock.mutation(
        'updateDisplayPreferences',
        { fields: Object.keys(patch) },
        ctx,
        mock.data.endpoints.updateDisplayPreferences,
        () => {
          const next = mergeDisplayPreferences(record, patch, mock.iso());
          if (!next) throw new ApiFailure(mock.data.endpoints.updateDisplayPreferences.error.error);
          record = next;
          return next;
        },
      ),
  };
};

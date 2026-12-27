/** Settings' mock fragment: one in-memory settings record, PATCHed section by section. */
import type { settingsApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { mergeSettings } from '../mock-store.ts';
import type { MockFeature } from './context.ts';

export const createSettingsMock: MockFeature<typeof settingsApi> = (mock) => {
  const variants = mock.data.endpoints.getSettings;
  const seededEmpty = mock.scenario.seedsEmpty('getSettings');
  let settings = seededEmpty ? variants.empty : variants.populated;
  return {
    getSettings: (_params, ctx) =>
      mock.query('getSettings', undefined, null, ctx, variants, (mode) =>
        mode === 'empty' && !seededEmpty ? variants.empty : settings,
      ),
    updateSettings: ({ body: patch }, ctx) =>
      // Section names only: settings values are never logged.
      mock.mutation('updateSettings', { sections: Object.keys(patch) }, ctx, mock.data.endpoints.updateSettings, () => {
        const next = mergeSettings(settings, patch, mock.iso());
        if (!next) throw new ApiFailure(mock.data.errors.invalidSettingsPatch.error);
        settings = next;
        return next;
      }),
  };
};

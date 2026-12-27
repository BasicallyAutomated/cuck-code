/**
 * Settings › "Language" (a shell settings section, capability `i18n.languagePicker`; the dialog titles it): the
 * LocalePicker over this build's languages (config/locales.ts; dev-only ones on dev surfaces), "System default"
 * first. A choice is stored on the device and the app reloads in it (src/copy/locale.ts decides the language once
 * per load, so every formatter, catalog and cached render follows).
 */
import { useState } from 'react';
import type { LocaleId } from '../../../config/locales.ts';
import { t } from '../../copy/index.ts';
import {
  availableLocales,
  readLocalePreference,
  writeLocalePreference,
  type LocalePreference,
} from '../../copy/locale.ts';
import { LocalePicker, type LocaleOption } from '@cuckcode/ui';
import { track } from '../analytics/track.ts';
import { useServices } from '../services.ts';

/** Reloads the page (a seam for tests). */
export type Reload = () => void;

export function LanguageSection({ reload }: { readonly reload?: Reload }) {
  const { platform } = useServices();
  const available = availableLocales(__DEV_SURFACES__);
  const [value, setValue] = useState<LocalePreference>(() => readLocalePreference(available));
  const options: readonly LocaleOption<LocalePreference>[] = [
    { value: 'system', label: t('platform.language.system') },
    ...available.map((locale) => ({
      value: locale.id as LocaleId,
      label: t(`platform.language.names.${locale.id as LocaleId}`),
    })),
  ];
  return (
    <LocalePicker
      label={t('platform.language.label')}
      description={t('platform.language.note')}
      value={value}
      options={options}
      onChange={(next) => {
        setValue(next);
        if (!writeLocalePreference(next)) return;
        track('locale_changed', { locale: next });
        platform.log('info', 'locale.changed', { locale: next });
        if (reload === undefined) window.location.reload();
        else reload();
      }}
    />
  );
}

export const Component = () => <LanguageSection />;

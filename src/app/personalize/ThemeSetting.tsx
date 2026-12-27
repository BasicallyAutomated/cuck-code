/**
 * Settings › Appearance › Theme (capability `personalize.themes`): the library's ThemePicker over the themes this build
 * offers. Choosing one applies it at once (the PersonalizeController sets `data-brand-theme`, which the generated
 * tokens answer) and stores it on the device and, with `personalize.sync`, in the person's account. Nothing shows
 * while the brand offers only its own theme.
 */
import { useMemo } from 'react';
import { useCopy } from '../../copy/index.ts';
import { usePersonalization, useThemeServices } from '../../theme/index.ts';
import { SettingRow, ThemePicker } from '@cuckcode/ui';
import { themeOptions } from './themes.ts';

export function ThemeSetting() {
  const t = useCopy();
  const { personalize } = useThemeServices();
  const choices = usePersonalization();
  const options = useMemo(() => themeOptions(personalize.themes), [personalize.themes]);
  if (options.length < 2) return null;
  return (
    <SettingRow>
      <ThemePicker
        label={t('personalize.themes.label')}
        description={t('personalize.themes.description')}
        value={choices.theme}
        themes={options}
        onChange={(theme) => {
          personalize.set({ theme });
        }}
      />
    </SettingRow>
  );
}

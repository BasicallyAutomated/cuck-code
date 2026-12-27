/**
 * The themes people may pick (capability `personalize.themes`), as ThemePicker options: the build's selectable themes
 * (the brand's `personalization.themes`, through virtual:brand-themes and the PersonalizeController) with their copy.
 * A theme the copy does not name shows its id: give a new variant its name and line in `personalize.themes` and an
 * entry here (docs/recipes/add-a-user-selectable-theme.md).
 */
import type { CopyText } from '../../copy/index.ts';
import { t } from '../../copy/index.ts';
import type { ThemeInfo } from '../../theme/index.ts';
import type { ThemeOption } from '@cuckcode/ui';

const NAMES: Readonly<Record<string, { readonly name: () => CopyText; readonly description: () => CopyText }>> = {
  default: {
    name: () => t('personalize.themes.names.default'),
    description: () => t('personalize.themes.descriptions.default'),
  },
  dusk: {
    name: () => t('personalize.themes.names.dusk'),
    description: () => t('personalize.themes.descriptions.dusk'),
  },
  'high-contrast': {
    name: () => t('personalize.themes.names.highContrast'),
    description: () => t('personalize.themes.descriptions.highContrast'),
  },
};

export function themeOptions(themes: readonly ThemeInfo[]): ThemeOption[] {
  return themes.map((theme) => {
    const copy = NAMES[theme.id];
    return copy === undefined
      ? { id: theme.id, name: theme.id }
      : { id: theme.id, name: copy.name(), description: copy.description() };
  });
}

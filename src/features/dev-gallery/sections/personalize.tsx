/**
 * The "Personalize" gallery section, made by pnpm new:component --section personalize: the accessibility options,
 * the text-size control and the theme cards for the brand's selectable themes (virtual:brand-themes, so it follows
 * `brand.personalization.themes`). Specimens go above the anchor; pnpm component:remove deletes the section again
 * with its last specimen.
 */
import { useState } from 'react';
import { THEMES } from 'virtual:brand-themes';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  AccessibilityOption,
  Grid,
  Stack,
  TextSizeControl,
  ThemeCard,
  ThemePicker,
  ThemePreview,
  type ThemeOption,
} from '@cuckcode/ui';

/** Sample names for the themes the template ships; any other variant shows its file name. */
function themeOption(id: string): ThemeOption {
  if (id === 'default') return { id, name: t('gallery.personalize.themePicker.default') };
  if (id === 'dusk') {
    return {
      id,
      name: t('gallery.personalize.themePicker.dusk'),
      description: t('gallery.personalize.themePicker.duskDescription'),
    };
  }
  if (id === 'high-contrast') {
    return {
      id,
      name: t('gallery.personalize.themePicker.highContrast'),
      description: t('gallery.personalize.themePicker.highContrastDescription'),
    };
  }
  return { id, name: id };
}

function AccessibilityOptionSpecimen() {
  const [underline, setUnderline] = useState(false);
  const [motion, setMotion] = useState('system');
  return (
    <Stack gap="0">
      <AccessibilityOption
        icon="motion"
        label={t('gallery.personalize.accessibilityOption.choiceLabel')}
        description={t('gallery.personalize.accessibilityOption.choiceDescription')}
        status={t('gallery.personalize.accessibilityOption.status')}
        control={{
          kind: 'choice',
          value: motion,
          options: (['system', 'reduce', 'full'] as const).map((value) => ({
            value,
            label: t(`gallery.personalize.accessibilityOption.${value}`),
          })),
          onChange: setMotion,
        }}
      />
      <AccessibilityOption
        icon="underline"
        label={t('gallery.personalize.accessibilityOption.switchLabel')}
        description={t('gallery.personalize.accessibilityOption.switchDescription')}
        control={{ kind: 'switch', checked: underline, onChange: setUnderline }}
      />
    </Stack>
  );
}

type Size = 'default' | 'large' | 'larger' | 'largest';

function TextSizeSpecimen() {
  const [value, setValue] = useState<Size>('default');
  const scales: Readonly<Record<Size, number>> = { default: 1, large: 1.125, larger: 1.25, largest: 1.5 };
  return (
    <TextSizeControl
      label={t('gallery.personalize.textSizeControl.label')}
      value={value}
      onChange={setValue}
      steps={(Object.keys(scales) as Size[]).map((step) => ({
        value: step,
        label: t(`gallery.personalize.textSizeControl.${step}`),
        scale: scales[step],
      }))}
    />
  );
}

function ThemePickerSpecimen() {
  const [value, setValue] = useState('default');
  return (
    <ThemePicker
      label={t('gallery.personalize.themePicker.label')}
      value={value}
      themes={THEMES.map((theme) => themeOption(theme.id))}
      onChange={setValue}
    />
  );
}

export function PersonalizeSection() {
  const sample = themeOption(THEMES[THEMES.length - 1]?.id ?? 'default');
  return (
    <GallerySection name="personalize" title={t('gallery.personalize.title')}>
      <Specimen caption={t('gallery.personalize.accessibilityOption.caption')}>
        <AccessibilityOptionSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.personalize.textSizeControl.caption')}>
        <TextSizeSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.personalize.themePreview.caption')}>
        <Grid gap="3" minColumn="sm">
          {THEMES.flatMap((theme) => [
            <ThemePreview key={`${theme.id}-light`} theme={theme.id} scheme="light" />,
            <ThemePreview key={`${theme.id}-dark`} theme={theme.id} scheme="dark" />,
          ])}
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.personalize.themeCard.caption')}>
        <ThemeCard
          theme={sample.id}
          name={sample.name}
          selected
          {...(sample.description === undefined ? {} : { description: sample.description })}
        />
      </Specimen>
      <Specimen caption={t('gallery.personalize.themePicker.caption')}>
        <ThemePickerSpecimen />
      </Specimen>
      {/* @gen:specimens:personalize */}
    </GallerySection>
  );
}

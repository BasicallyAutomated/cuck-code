/**
 * Settings › Accessibility (capability `personalize.accessibility`): reduced motion, high contrast, text size, the
 * reading font (`personalize.readingFont`), underlined links and a stronger focus ring. Every change applies at once
 * through the PersonalizeController (root attributes the generated tokens answer; docs/recipes/accessibility-settings.md)
 * and is stored on the device, and with `personalize.sync` in the person's account.
 *
 * The rows are data (OPTIONS, rendered as the library's AccessibilityOption): add a choice to config/personalize.ts,
 * its tokens to the brand plugin, then one spec here.
 */
import { memo, useMemo } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import {
  CONTRAST_CHOICES,
  MOTION_CHOICES,
  TEXT_SIZES,
  type Personalization,
  type TextSizeId,
} from '../../../config/personalize.ts';
import { useCopy, type CopyText } from '../../copy/index.ts';
import { useOsSignals, usePersonalization, useThemeServices, type OsSignals } from '../../theme/index.ts';
import {
  AccessibilityOption,
  SettingRow,
  SettingsSection,
  TextSizeControl,
  type AccessibilityOptionProps,
  type IconName,
  type TextSizeStep,
} from '@cuckcode/ui';

type Set = (patch: Partial<Personalization>) => void;
type T = ReturnType<typeof useCopy>;

/** One row: its id, and its props for the current choices (null: not offered in this build). */
interface OptionSpec {
  readonly id: string;
  readonly props: (choices: Personalization, set: Set, t: T, os: OsSignals) => AccessibilityOptionProps | null;
}

const toggle = (
  icon: IconName,
  label: CopyText,
  description: CopyText,
  checked: boolean,
  onChange: (checked: boolean) => void,
): AccessibilityOptionProps => ({ icon, label, description, control: { kind: 'switch', checked, onChange } });

const OPTIONS: readonly OptionSpec[] = [
  {
    id: 'motion',
    props: (choices, set, t, os) => ({
      icon: 'motion',
      label: t('personalize.accessibility.motion.label'),
      description: t('personalize.accessibility.motion.description'),
      control: {
        kind: 'choice',
        value: choices.motion,
        options: MOTION_CHOICES.map((value) => ({ value, label: t(`personalize.accessibility.motion.${value}`) })),
        onChange: (value) => {
          const motion = MOTION_CHOICES.find((choice) => choice === value);
          if (motion !== undefined) set({ motion });
        },
      },
      ...(choices.motion === 'system'
        ? {
            status: os.reducedMotion
              ? t('personalize.accessibility.motion.systemReduces')
              : t('personalize.accessibility.motion.systemPlays'),
          }
        : {}),
    }),
  },
  {
    id: 'contrast',
    props: (choices, set, t, os) => ({
      icon: 'contrast',
      label: t('personalize.accessibility.contrast.label'),
      description: t('personalize.accessibility.contrast.description'),
      control: {
        kind: 'choice',
        value: choices.contrast,
        options: CONTRAST_CHOICES.map((value) => ({
          value,
          label: t(`personalize.accessibility.contrast.${value}`),
        })),
        onChange: (value) => {
          const contrast = CONTRAST_CHOICES.find((choice) => choice === value);
          if (contrast !== undefined) set({ contrast });
        },
      },
      ...(choices.contrast === 'system'
        ? {
            status: os.moreContrast
              ? t('personalize.accessibility.contrast.systemMore')
              : t('personalize.accessibility.contrast.systemStandard'),
          }
        : {}),
    }),
  },
  {
    id: 'font',
    props: (choices, set, t) =>
      CAPABILITIES.personalize.readingFont
        ? toggle(
            'readingFont',
            t('personalize.accessibility.font.label'),
            t('personalize.accessibility.font.description'),
            choices.font === 'reading',
            (on) => {
              set({ font: on ? 'reading' : 'brand' });
            },
          )
        : null,
  },
  {
    id: 'underlineLinks',
    props: (choices, set, t) =>
      toggle(
        'underline',
        t('personalize.accessibility.underlineLinks.label'),
        t('personalize.accessibility.underlineLinks.description'),
        choices.underlineLinks,
        (underlineLinks) => {
          set({ underlineLinks });
        },
      ),
  },
  {
    id: 'focusEmphasis',
    props: (choices, set, t) =>
      toggle(
        'focusRing',
        t('personalize.accessibility.focusEmphasis.label'),
        t('personalize.accessibility.focusEmphasis.description'),
        choices.focusEmphasis,
        (focusEmphasis) => {
          set({ focusEmphasis });
        },
      ),
  },
];

export const AccessibilitySection = memo(function AccessibilitySection() {
  const t = useCopy();
  const { personalize } = useThemeServices();
  const choices = usePersonalization();
  const os = useOsSignals();
  const set: Set = personalize.set;
  const steps = useMemo<readonly TextSizeStep<TextSizeId>[]>(
    () =>
      TEXT_SIZES.map((step) => ({
        value: step.id,
        label: t(`personalize.accessibility.textSize.steps.${step.id}`),
        scale: step.scale,
      })),
    [t],
  );
  const [motion, contrast, ...toggles] = OPTIONS;
  const row = (spec: OptionSpec | undefined) => {
    const props = spec?.props(choices, set, t, os) ?? null;
    return props === null || spec === undefined ? null : <AccessibilityOption key={spec.id} {...props} />;
  };

  return (
    <SettingsSection
      headingLevel={3}
      id="settings-accessibility"
      title={t('personalize.accessibility.title')}
      description={t('personalize.accessibility.description')}
    >
      {row(motion)}
      {row(contrast)}
      <SettingRow description={t('personalize.accessibility.textSize.description')}>
        <TextSizeControl
          label={t('personalize.accessibility.textSize.label')}
          value={choices.textSize}
          steps={steps}
          onChange={(textSize) => {
            set({ textSize });
          }}
        />
      </SettingRow>
      {toggles.map(row)}
    </SettingsSection>
  );
});

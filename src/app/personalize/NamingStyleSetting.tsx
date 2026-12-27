/**
 * Settings › Appearance › Naming style (A1.14; docs/design/DESIGN.md § Naming styles): the person picks the words
 * {appName} uses for its own things, cuck (the joke) or standard (plain, for work use). The control shows the style
 * that applies now (a person who never chose sees the brand pack's default selected); choosing stores the pick on the
 * device and, with `personalize.sync`, in the person's account. A line under it names three words of the style, so
 * the choice is never a guess. A language without cuck wording shows standard, and says so.
 */
import { useMemo } from 'react';
import { useCopy } from '../../copy/index.ts';
import { usePersonalization, useThemeServices } from '../../theme/index.ts';
import { SegmentedControl, SettingRow, Stack, Text, type SegmentedOption } from '@cuckcode/ui';
import { languageStyles, namingStyleOf } from './naming-style.ts';
import type { NamingStyle } from '@cuckcode/ui/commands';

export function NamingStyleSetting() {
  const t = useCopy();
  const { personalize } = useThemeServices();
  const choices = usePersonalization();
  const styles = languageStyles();
  const style = namingStyleOf(choices.namingStyle, styles);
  const options = useMemo<readonly SegmentedOption<NamingStyle>[]>(
    () => [
      { value: 'cuck', label: t('personalize.namingStyle.cuck') },
      { value: 'standard', label: t('personalize.namingStyle.standard') },
    ],
    [t],
  );
  return (
    <SettingRow description={t('personalize.namingStyle.description')}>
      <Stack gap="2">
        {styles.includes('cuck') ? (
          <SegmentedControl
            label={t('personalize.namingStyle.label')}
            value={style}
            options={options}
            onChange={(namingStyle) => {
              personalize.set({ namingStyle });
            }}
          />
        ) : (
          <Text weight="medium">{t('personalize.namingStyle.label')}</Text>
        )}
        <Text size="sm" tone="subtle">
          {t('personalize.namingStyle.preview', {
            agent: t(`vocab.agent.${style}`),
            subagents: t(`vocab.subagents.${style}`),
            killSwitch: t(`vocab.killSwitch.${style}`),
          })}
        </Text>
        {styles.includes('cuck') ? null : (
          <Text size="sm" tone="subtle">
            {t('personalize.namingStyle.languageOnly')}
          </Text>
        )}
      </Stack>
    </SettingRow>
  );
}

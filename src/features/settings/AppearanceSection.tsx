import { memo, useMemo } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { NamingStyleSetting } from '../../app/personalize/NamingStyleSetting.tsx';
import { ThemeSetting } from '../../app/personalize/ThemeSetting.tsx';
import { useServices } from '../../app/services.ts';
import { useCopy } from '../../copy/index.ts';
import type { ThemePreference } from '../../platform/types.ts';
import { useThemePreference, useThemeServices, useZoomLevel, ZOOM_LEVELS } from '../../theme/index.ts';
import {
  Inline,
  Kbd,
  SegmentedControl,
  Select,
  SettingRow,
  SettingsSection,
  Text,
  type SegmentedOption,
  type SelectOption,
} from '@cuckcode/ui';

/**
 * The zoom chords, shown as hints: the app's own in Tauri, the browser's on the web (same keys). Only where a
 * keyboard is the primary input (`platform.finePointer`): touch browsers have no such shortcuts (they pinch).
 */
const ZOOM_CHORDS = ['Mod+=', 'Mod+-', 'Mod+0'] as const;

/**
 * Device-local view preferences: light / dark / system and zoom (never sent to the server), the brand theme
 * (capability `personalize.themes`) and the naming style (A1.14), both synced with the account by `personalize.sync`. Applied instantly; theme-boot
 * reads them before the next launch's first paint.
 */
export const AppearanceSection = memo(function AppearanceSection() {
  const t = useCopy();
  const { platform } = useServices();
  const { theme, zoom } = useThemeServices();
  const preference = useThemePreference();
  const level = useZoomLevel();

  const themeOptions = useMemo<readonly SegmentedOption<ThemePreference>[]>(
    () => [
      { value: 'system', label: t('settings.appearance.theme.system'), icon: 'monitor' },
      { value: 'light', label: t('settings.appearance.theme.light'), icon: 'sun' },
      { value: 'dark', label: t('settings.appearance.theme.dark'), icon: 'moon' },
    ],
    [t],
  );
  const zoomOptions = useMemo<readonly SelectOption<string>[]>(
    () =>
      ZOOM_LEVELS.map((value) => ({
        value: String(value),
        label: t('settings.appearance.zoom.level', { percent: Math.round(value * 100) }),
      })),
    [t],
  );

  // Three separate shortcuts, set apart by a drawn separator after each but the last (so they never read as one
  // long chord). Wraps between shortcuts: at 200% text on a phone-width card they do not fit on one line.
  const shortcuts = platform.finePointer ? (
    <Inline gap="2" align="center" wrap role="group" aria-label={t('settings.appearance.zoom.shortcuts')}>
      {ZOOM_CHORDS.map((chord, index) => (
        <Inline key={chord} gap="2" align="center">
          <Kbd chord={chord} />
          {index < ZOOM_CHORDS.length - 1 ? (
            <Text size="xs" tone="subtle">
              <span aria-hidden="true">{t('settings.appearance.zoom.separator')}</span>
            </Text>
          ) : null}
        </Inline>
      ))}
    </Inline>
  ) : null;

  return (
    <SettingsSection
      headingLevel={3}
      id="settings-look"
      title={t('settings.appearance.title')}
      description={t('settings.appearance.description')}
    >
      <SettingRow description={t('settings.appearance.theme.description')}>
        <SegmentedControl
          label={t('settings.appearance.theme.label')}
          value={preference}
          options={themeOptions}
          onChange={(next) => {
            void theme.setPreference(next);
          }}
        />
      </SettingRow>
      {/* The brand's selectable themes, as cards (capability `personalize.themes`). */}
      {CAPABILITIES.personalize.themes ? <ThemeSetting /> : null}
      {/* The words the app uses for its own things (A1.14): cuck or standard. */}
      <NamingStyleSetting />
      {zoom.supported ? (
        <SettingRow description={t('settings.appearance.zoom.description')}>
          <Inline gap="3" align="center" wrap>
            <Select
              label={t('settings.appearance.zoom.label')}
              value={String(level)}
              options={zoomOptions}
              onChange={(next) => {
                void zoom.setZoom(Number(next));
              }}
            />
            {shortcuts}
          </Inline>
        </SettingRow>
      ) : (
        // Browsers zoom the page themselves; the app shows how instead of a control that would fight it.
        <SettingRow
          description={
            platform.finePointer ? t('settings.appearance.zoom.browser') : t('settings.appearance.zoom.browserTouch')
          }
        >
          <Inline gap="3" align="center" wrap>
            <Text weight="medium">{t('settings.appearance.zoom.label')}</Text>
            {shortcuts}
          </Inline>
        </SettingRow>
      )}
    </SettingsSection>
  );
});

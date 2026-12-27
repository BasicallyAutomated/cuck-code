import { useState } from 'react';
import { useCopy } from '../../copy/index.ts';
import { Button, Inline, SettingsSection, Stack, Text, Wordmark } from '@cuckcode/ui';
import { LicencesDialog } from './LicencesDialog.tsx';

/**
 * App identity from the brand (name via `{appName}`) and the build (package version + build id), and the
 * open-source licences (the build's third-party notices, in their own dialog).
 */
export function AboutSection() {
  const t = useCopy();
  const [licencesOpen, setLicencesOpen] = useState(false);
  return (
    <SettingsSection headingLevel={3} id="settings-about" title={t('settings.about.title')}>
      <Stack gap="4">
        <Stack gap="2">
          {/* Decorative: the app name is spelled out under it. */}
          <Wordmark size="lg" decorative />
          <Stack gap="0.5">
            <Text weight="semibold">{t('settings.about.name')}</Text>
            <Text size="sm" tone="muted">
              {t('settings.about.version', { version: __APP_VERSION__ })}
            </Text>
            <Text size="xs" tone="subtle" mono>
              {t('settings.about.build', { build: __BUILD_ID__ })}
            </Text>
          </Stack>
        </Stack>
        <Inline gap="2">
          <Button
            variant="secondary"
            size="sm"
            aria-haspopup="dialog"
            onClick={() => {
              setLicencesOpen(true);
            }}
          >
            {t('settings.about.licences.open')}
          </Button>
        </Inline>
        <LicencesDialog open={licencesOpen} onOpenChange={setLicencesOpen} />
      </Stack>
    </SettingsSection>
  );
}

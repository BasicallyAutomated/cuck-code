/**
 * Platform (dev and e2e builds only: src/features/lab/modules.ts contributes it only there): the developer panel for
 * the platform pieces — every remote flag with local overrides (FlagOverridesPanel), analytics consent and the
 * latest tracked events, and a reset for the tours. Glue only: library components over src/app's flag, analytics and tour stores.
 */
import { useSyncExternalStore } from 'react';
import type { FlagName } from '../../../config/flags.ts';
import { setAnalyticsConsent, useAnalyticsConsent } from '../../app/analytics/consent.ts';
import { recentAnalyticsEvents, subscribeAnalyticsEvents, type TrackedEvent } from '../../app/analytics/track.ts';
import { clearFlagOverrides, setFlagOverride } from '../../app/flags/store.ts';
import { useFlagStates } from '../../app/flags/use-flag.ts';
import { resetTours } from '../../app/tours/seen.ts';
import { useCopy } from '../../copy/index.ts';
import {
  ActionBar,
  DataTable,
  FlagOverridesPanel,
  SettingRow,
  SettingsSection,
  Stack,
  Switch,
  useToast,
} from '@cuckcode/ui';

let cachedEvents: readonly TrackedEvent[] = [];
const readEvents = (): readonly TrackedEvent[] => {
  const next = recentAnalyticsEvents();
  if (next.length !== cachedEvents.length || next[0] !== cachedEvents[0]) cachedEvents = next;
  return cachedEvents;
};

export function PlatformView() {
  const t = useCopy();
  const toast = useToast();
  const flags = useFlagStates();
  const consent = useAnalyticsConsent();
  const events = useSyncExternalStore(subscribeAnalyticsEvents, readEvents, readEvents);
  return (
    <Stack gap="8">
      <SettingsSection
        headingLevel={2}
        id="lab-platform-flags"
        title={t('platform.dev.flags.title')}
        description={t('platform.dev.flags.description')}
      >
        <FlagOverridesPanel
          label={t('platform.dev.flags.label')}
          flags={flags}
          onOverride={(name, value) => {
            setFlagOverride(name as FlagName, value);
          }}
          onReset={clearFlagOverrides}
        />
      </SettingsSection>
      <SettingsSection
        headingLevel={2}
        id="lab-platform-analytics"
        title={t('platform.dev.analytics.title')}
        description={t('platform.dev.analytics.description')}
      >
        <SettingRow description={t('platform.dev.analytics.consentDescription')}>
          <Switch
            label={t('platform.dev.analytics.consent')}
            checked={consent === 'granted'}
            onChange={(next) => {
              setAnalyticsConsent(next ? 'granted' : 'denied');
            }}
          />
        </SettingRow>
        <DataTable
          label={t('platform.dev.analytics.label')}
          rows={events}
          getRowId={(event) => `${event.event}-${String(event.at)}`}
          maxHeight="md"
          empty={{
            title: t('platform.dev.analytics.empty'),
            description: t('platform.dev.analytics.emptyDescription'),
            icon: 'routeAnalytics',
          }}
          columns={[
            { id: 'event', header: t('platform.dev.analytics.event'), cell: (event) => event.event, rowHeader: true },
            {
              id: 'props',
              header: t('platform.dev.analytics.props'),
              cell: (event) =>
                Object.entries(event.props)
                  .map(([key, value]) => `${key}=${String(value)}`)
                  .join(' '),
            },
          ]}
        />
      </SettingsSection>
      <SettingsSection
        headingLevel={2}
        id="lab-platform-tours"
        title={t('platform.dev.tours.title')}
        description={t('platform.dev.tours.description')}
      >
        <ActionBar
          align="start"
          size="md"
          actions={[
            {
              id: 'reset',
              label: t('platform.dev.tours.reset'),
              onSelect: () => {
                resetTours();
                toast.show({ tone: 'success', title: t('platform.dev.tours.done') });
              },
            },
          ]}
        />
      </SettingsSection>
    </Stack>
  );
}

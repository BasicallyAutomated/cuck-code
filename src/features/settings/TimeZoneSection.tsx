/**
 * Settings › General › Time zone (2026-12-12): the zone the agents, Claude Code and the app's own notes give times in. It starts as the
 * browser's (src/app/time-zone-sync.ts); a pick here is kept, and the next reply uses it.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { SETTINGS_QUERY_KEY, useSettingsQuery } from '../../app/server-settings.ts';
import { useServices } from '../../app/services.ts';
import { browserTimeZone } from '../../app/time-zone-sync.ts';
import { useCopy, type CopyText } from '../../copy/index.ts';
import { Select, SettingRow, useToast } from '@cuckcode/ui';

/** Every zone this browser knows (a zone's name is a fixed identifier, shown as it is). */
function knownZones(): readonly string[] {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return [];
  }
}

export function TimeZoneSection() {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const settings = useSettingsQuery();
  const saved = settings.data?.region.timeZone ?? '';
  const current = saved === '' ? (browserTimeZone() ?? 'UTC') : saved;
  const zones = useMemo(() => {
    const all = knownZones();
    return all.includes(current) ? all : [current, ...all];
  }, [current]);
  const change = useMutation({
    mutationFn: (timeZone: string) => api.updateSettings({ region: { timeZone } }),
    onSuccess: (updated) => {
      client.setQueryData(SETTINGS_QUERY_KEY, updated);
    },
    onError: () => {
      toast.show({ title: t('settings.region.timeZone.failed'), tone: 'danger' });
    },
  });
  return (
    <SettingRow description={t('settings.region.timeZone.description')}>
      <Select
        label={t('settings.region.timeZone.label')}
        value={change.isPending ? change.variables : current}
        // A zone's name (America/Chicago) is an identifier, the same in every language.
        options={zones.map((zone) => ({ value: zone, label: zone as CopyText }))}
        onChange={(next) => {
          if (next !== current) change.mutate(next);
        }}
      />
    </SettingRow>
  );
}

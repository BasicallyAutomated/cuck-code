/**
 * Settings › Working together › Changes from paired instances (L.23; contract src/api/contract/swarm.ts): THIS box's
 * own rule for whether the instances paired with it may change it over the swarm (its machines' ceilings, Accept
 * workers), off by default, and every change one of them asked, applied or refused, newest first.
 */
import { useMutation } from '@tanstack/react-query';
import type { SwarmRemoteChange, SwarmStatus } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { SettingRow, Stack, Switch, Text } from '@cuckcode/ui';
import { useMutationErrorToast } from '../../mutation-toast.ts';
import { useServices } from '../../services.ts';

export function SwarmChanges({ swarm, onChange }: { swarm: SwarmStatus; onChange: (next: SwarmStatus) => void }) {
  const t = useCopy();
  const { api } = useServices();
  const failed = useMutationErrorToast();
  const allow = useMutation({
    mutationFn: (on: boolean) => api.updateSwarmSettings({ allowRemoteChanges: on }),
    onSuccess: onChange,
    onError: failed(t('localMode.swarm.changes.failed')),
  });
  const { allowed, recent } = swarm.remoteChanges;
  return (
    <>
      <SettingRow>
        <Switch
          label={t('localMode.swarm.changes.switchLabel')}
          description={allowed ? t('localMode.swarm.changes.on') : t('localMode.swarm.changes.off')}
          checked={allowed}
          disabled={allow.isPending}
          onChange={(on) => {
            allow.mutate(on);
          }}
        />
      </SettingRow>
      <SettingRow description={t('localMode.swarm.changes.recentHint')}>
        <Stack gap="2">
          <Text weight="semibold">{t('localMode.swarm.changes.recentTitle')}</Text>
          {recent.length === 0 ? (
            <Text tone="muted">{t('localMode.swarm.changes.none')}</Text>
          ) : (
            recent.slice(0, 10).map((change) => <ChangeLine key={change.id} change={change} />)
          )}
        </Stack>
      </SettingRow>
    </>
  );
}

function ChangeLine({ change }: { change: SwarmRemoteChange }) {
  const t = useCopy();
  const what =
    change.kind === 'ceiling'
      ? t('localMode.swarm.changes.ceiling', { machine: change.machine ?? '', value: change.value })
      : t('localMode.swarm.changes.acceptWorkers', { value: change.value });
  return (
    <Text tone={change.outcome === 'applied' ? 'default' : 'muted'}>
      {change.outcome === 'applied'
        ? t('localMode.swarm.changes.applied', { from: change.from, what })
        : t('localMode.swarm.changes.refused', { from: change.from, what, reason: change.reason ?? '' })}
    </Text>
  );
}

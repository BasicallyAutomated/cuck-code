/**
 * Project settings › Supervisor (backlog supervisor-behavior-configurable, 2026-12-07): one switch per protection, each with what it does and what
 * turning it off risks. Every protection is on unless this project (or its organisation) turned it off; the switches
 * edit the project's own layer (`updateCodeSupervisorProtections`, saved with the rest of the settings). A switch set
 * back to what the organisation has leaves the project's layer, so it follows the organisation again.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { CodeSupervisorStatus } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { StateView, Stack, Switch, Text } from '@cuckcode/ui';
import { PROTECTION_GROUPS, supervisorKey, withProtection, type ProtectionLayer } from './protection-layer.ts';

export function SupervisorProtections({
  projectId,
  value,
  onChange,
}: {
  readonly projectId: string;
  /** The project's layer as edited, or null while untouched (the saved one shows). */
  readonly value: ProtectionLayer | null;
  readonly onChange: (layer: ProtectionLayer) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const status = useQuery({
    queryKey: supervisorKey(projectId),
    queryFn: ({ signal }) => api.getCodeSupervisor(projectId, { signal }),
  });
  const { refetch } = status;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Stack gap="2">
      <Text weight="semibold">{t('code.settings.supervisor.title')}</Text>
      <Text size="sm" tone="muted">
        {t('code.settings.supervisor.description')}
      </Text>
      <StateView<CodeSupervisorStatus>
        state={toAsyncState({ status: status.status, data: status.data, error: status.error }, retry)}
        label={t('code.settings.supervisor.region')}
        errorTitle={t('code.settings.supervisor.loadFailed')}
      >
        {(loaded) => {
          const { organization } = loaded.protections;
          const layer = value ?? loaded.protections.project;
          const readOnly = !loaded.canEditProject;
          return (
            <Stack gap="4">
              {PROTECTION_GROUPS.map((group) => (
                <Stack key={group.id} gap="2">
                  <Text size="sm" weight="semibold" tone="muted">
                    {t(`code.settings.supervisor.groups.${group.id}`)}
                  </Text>
                  {group.keys.map((key) => (
                    <Switch
                      key={key}
                      id={`code-settings-protection-${key}`}
                      label={t(`code.settings.supervisor.protections.${key}.label`)}
                      description={t(`code.settings.supervisor.protections.${key}.description`)}
                      checked={layer[key] ?? organization[key] ?? true}
                      disabled={readOnly}
                      onChange={(on) => {
                        onChange(withProtection(layer, organization, key, on));
                      }}
                    />
                  ))}
                </Stack>
              ))}
              {readOnly ? (
                <Text size="sm" tone="muted">
                  {t('code.settings.supervisor.readOnly')}
                </Text>
              ) : null}
            </Stack>
          );
        }}
      </StateView>
    </Stack>
  );
}

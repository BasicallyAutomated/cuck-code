/**
 * A chat's own supervisor switches, in its settings (2026-12-10; CodeSession.protections). Each switch starts at this project's (Project settings › Supervisor); one
 * changed here applies to this chat and its subagents only, and one set back to the project's follows the project
 * again. The project's switches come from the supervisor chip's query, so the two share one answer.
 */
import { useQuery } from '@tanstack/react-query';
import type { SupervisorProtectionKey } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Stack, Switch, Text } from '@cuckcode/ui';
import {
  PROTECTION_GROUPS,
  supervisorKey,
  withProtection,
  type ProtectionLayer,
} from '../project-settings/protection-layer.ts';

export function SessionProtections({
  projectId,
  value,
  onChange,
}: {
  readonly projectId: string;
  /** The chat's own layer as edited. */
  readonly value: ProtectionLayer;
  readonly onChange: (layer: ProtectionLayer) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const status = useQuery({
    queryKey: supervisorKey(projectId),
    queryFn: ({ signal }) => api.getCodeSupervisor(projectId, { signal }),
  });
  const project = status.data?.protections.effective;
  const description = (key: SupervisorProtectionKey) => {
    const what = t(`code.settings.supervisor.protections.${key}.description`);
    if (value[key] === undefined || project === undefined) return what;
    return t('code.agent.limits.supervisorOwn', {
      description: what,
      project: project[key] ? t('code.agent.limits.supervisorOn') : t('code.agent.limits.supervisorOff'),
    });
  };
  return (
    <Stack gap="3">
      <Stack gap="1">
        <Text weight="semibold">{t('code.agent.limits.supervisor')}</Text>
        <Text size="sm" tone="muted">
          {t('code.agent.limits.supervisorDescription')}
        </Text>
      </Stack>
      {project === undefined ? (
        <Text size="sm" tone="muted">
          {status.isError ? t('code.settings.supervisor.loadFailed') : t('code.agent.limits.supervisorLoading')}
        </Text>
      ) : (
        PROTECTION_GROUPS.map((group) => (
          <Stack key={group.id} gap="2">
            <Text size="sm" weight="semibold" tone="muted">
              {t(`code.settings.supervisor.groups.${group.id}`)}
            </Text>
            {group.keys.map((key) => (
              <Switch
                key={key}
                id={`session-settings-protection-${key}`}
                label={t(`code.settings.supervisor.protections.${key}.label`)}
                description={description(key)}
                checked={value[key] ?? project[key]}
                onChange={(on) => {
                  onChange(withProtection(value, project, key, on));
                }}
              />
            ))}
          </Stack>
        ))
      )}
    </Stack>
  );
}

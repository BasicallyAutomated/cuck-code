/**
 * The project's placement policies (A4g.12): which machine runs each kind of job, and which workflows refer to each
 * policy. A workflow names a policy and never repeats its rules, so changing a policy moves every workflow that uses
 * it. Read-only here; an agent or the API saves a new version with a note.
 */
import { useQuery } from '@tanstack/react-query';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { ListRow, RowList, SettingsSection, Stack, StateView, Text } from '@cuckcode/ui';
import { placementKey } from './keys.ts';

export function PlacementSection({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const list = useQuery({
    queryKey: placementKey(projectId),
    queryFn: ({ signal }) => api.listCodePlacementPolicies(projectId, { signal }),
  });
  const { refetch } = list;
  return (
    <SettingsSection id="code-workflows-placement" title={t('code.workflows.placement.title')}>
      <Stack gap="2">
        <Text tone="muted">{t('code.workflows.placement.help')}</Text>
        <StateView
          state={toAsyncState({ status: list.status, data: list.data, error: list.error }, () => {
            void refetch();
          })}
          label={t('code.workflows.placement.listLabel')}
          isEmpty={(data) => data.policies.length === 0}
          empty={{ icon: 'routeTasks', title: t('code.workflows.placement.empty') }}
          errorTitle={t('code.workflows.placement.error')}
        >
          {(data) => (
            <RowList label={t('code.workflows.placement.listLabel')}>
              {data.policies.map((policy) => (
                <ListRow
                  key={policy.name}
                  title={policy.name}
                  titleMono
                  description={[
                    ...policy.rules.map((rule) =>
                      t('code.workflows.placement.rule', {
                        kind: t(`code.workflows.placement.kind.${rule.kind}`),
                        steps: rule.steps.length === 0 ? t('code.workflows.placement.anyStep') : rule.steps.join(', '),
                        machine: rule.machine,
                      }),
                    ),
                    ...(policy.fallback === null
                      ? []
                      : [t('code.workflows.placement.fallback', { machine: policy.fallback })]),
                  ].join(' · ')}
                  meta={[
                    { id: 'version', label: t('code.workflows.placement.version', { version: policy.version }) },
                    ...(policy.usedBy.length === 0
                      ? []
                      : [
                          {
                            id: 'used',
                            label: t('code.workflows.placement.usedBy', { names: policy.usedBy.join(', ') }),
                          },
                        ]),
                  ]}
                />
              ))}
            </RowList>
          )}
        </StateView>
      </Stack>
    </SettingsSection>
  );
}

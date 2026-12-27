/**
 * The project's incidents (A4b.9): each deploy that broke something, from a failed health gate or an outside alert,
 * with the deploy it was (version, card, who accepted it, whether it can be undone), its trail, and one click that
 * rolls it back to the target's `:rollback` images through the deploy runner. When the click is not offered the
 * panel says why (a deploy that dropped data names the snapshot to restore by hand). Loaded lazily (./panel.tsx).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CodeIncident, CodeIncidentList } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Callout,
  MetaLine,
  RowList,
  ListRow,
  ScrollArea,
  SettingsSection,
  Stack,
  StateView,
  Text,
  useConfirm,
  useToast,
  type Tone,
} from '@cuckcode/ui';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useWorkspace } from '../../state/workspace.ts';

const incidentsKey = (projectId: string) => [...CODE_QUERY_KEY, 'incidents', projectId] as const;

const STATUS_TONE: Record<CodeIncident['status'], Tone> = {
  open: 'danger',
  rolling_back: 'warning',
  rolled_back: 'neutral',
  resolved: 'success',
};

function IncidentCard({ incident, projectId }: { readonly incident: CodeIncident; readonly projectId: string }) {
  const t = useCopy();
  const toast = useToast();
  const confirm = useConfirm();
  const { api } = useServices();
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: incidentsKey(projectId) });
  const failed = (title: CopyText) => (error: unknown) => {
    void refresh();
    toast.show({ title, description: t(`errors.code.${toApiErrorBody(error).code}`), tone: 'danger' });
  };
  const rollback = useMutation({
    mutationFn: () => api.rollbackCodeIncident(incident.id),
    onSuccess: () => {
      void refresh();
      toast.show({
        title: t('code.incidents.rollingBack', { version: incident.previousVersion ?? '' }),
        tone: 'success',
      });
    },
    onError: failed(t('code.incidents.rollbackFailed')),
  });
  const resolve = useMutation({
    mutationFn: () => api.resolveCodeIncident(incident.id, { note: '' }),
    onSuccess: () => {
      void refresh();
      toast.show({ title: t('code.incidents.resolvedToast'), tone: 'success' });
    },
    onError: failed(t('code.incidents.resolveFailed')),
  });
  const ask = async () => {
    const yes = await confirm({
      title: t('code.incidents.confirm.title', {
        target: incident.targetName,
        version: incident.previousVersion ?? '',
      }),
      description: t('code.incidents.confirm.description', { version: incident.version }),
      confirmLabel: t('code.incidents.confirm.confirm'),
      tone: 'danger',
    });
    if (yes) rollback.mutate();
  };
  const blocked = incident.rollbackBlocked;
  return (
    <SettingsSection id={`code-incident-${incident.id}`} title={t('code.incidents.data', { text: incident.title })}>
      <Stack gap="3">
        <div>
          <Badge tone={STATUS_TONE[incident.status]}>{t(`code.incidents.status.${incident.status}`)}</Badge>{' '}
          <Badge tone="neutral">{t(`code.incidents.source.${incident.source}`)}</Badge>
        </div>
        <Text tone="muted">{incident.detail}</Text>
        <MetaLine
          items={[
            { id: 'opened', label: t('code.incidents.opened'), time: incident.openedAt },
            {
              id: 'deploy',
              label: t('code.incidents.deploy', {
                version: incident.version,
                previous: incident.previousVersion ?? t('code.incidents.noPrevious'),
              }),
            },
            { id: 'accepted', label: t('code.incidents.acceptedBy', { name: incident.acceptedBy }) },
          ]}
        />
        {blocked === null ? (
          <div>
            <Button variant="danger" icon="undo" loading={rollback.isPending} onClick={() => void ask()}>
              {t('code.incidents.rollback', { version: incident.previousVersion ?? '' })}
            </Button>
          </div>
        ) : (
          <Callout
            tone={blocked === 'not_reversible' ? 'danger' : 'neutral'}
            title={t(`code.incidents.blocked.${blocked}`)}
          >
            {blocked === 'not_reversible'
              ? t('code.incidents.notReversibleHelp', {
                  reasons: incident.notReversibleBecause.join('; '),
                  snapshot: incident.snapshotPath ?? t('code.incidents.noSnapshot'),
                })
              : null}
          </Callout>
        )}
        {incident.status === 'resolved' ? null : (
          <div>
            <Button
              variant="secondary"
              loading={resolve.isPending}
              onClick={() => {
                resolve.mutate();
              }}
            >
              {t('code.incidents.resolve')}
            </Button>
          </div>
        )}
        <RowList label={t('code.incidents.trail')} isEmpty={incident.trail.length === 0}>
          {incident.trail.map((entry, index) => (
            <ListRow
              key={`${entry.at}-${String(index)}`}
              title={t(`code.incidents.action.${entry.action}`, { actor: entry.actor })}
              description={entry.detail}
              meta={[{ id: 'at', label: t('code.incidents.at'), time: entry.at }]}
            />
          ))}
        </RowList>
      </Stack>
    </SettingsSection>
  );
}

/** The panel: the open project's incidents. */
export function IncidentsView() {
  const { project } = useWorkspace();
  return <IncidentsList projectId={project.id} />;
}

/** One project's incidents, in the four states (loading, empty, error, the list). */
export function IncidentsList({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery({
    queryKey: incidentsKey(projectId),
    queryFn: ({ signal }) => api.listCodeIncidents({ projectId }, { signal }),
    refetchInterval: 15_000,
  });
  const { refetch } = query;
  return (
    <ScrollArea label={t('code.incidents.label')} focusable>
      <Stack gap="4">
        <Text tone="muted">{t('code.incidents.intro')}</Text>
        <StateView
          state={toAsyncState({ status: query.status, data: query.data, error: query.error }, () => {
            void refetch();
          })}
          label={t('code.incidents.listLabel')}
          isEmpty={(list: CodeIncidentList) => list.incidents.length === 0}
          empty={{
            icon: 'warning',
            title: t('code.incidents.empty.title'),
            description: t(
              query.data?.runnerConfigured === false
                ? 'code.incidents.empty.noRunner'
                : 'code.incidents.empty.description',
            ),
          }}
          errorTitle={t('code.incidents.errorTitle')}
        >
          {(list) => (
            <Stack gap="4">
              {list.incidents.map((incident) => (
                <IncidentCard key={incident.id} incident={incident} projectId={projectId} />
              ))}
            </Stack>
          )}
        </StateView>
      </Stack>
    </ScrollArea>
  );
}

/**
 * The project's backups (A4b.7): the nightly bundles (every ref, checkpoints included), whether the newest still
 * restores to exactly what the project holds, and a button to check that now. A server admin also sees the
 * retention and last night's totals, and can change the retention.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeBackupSettings, CodeProjectBackup } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, pluralForm, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Callout,
  EmptyState,
  ListRow,
  MetaLine,
  NumberField,
  RowList,
  ScrollArea,
  SettingsSection,
  Stack,
  Text,
  formatBytes,
  useToast,
  type Tone,
} from '@cuckcode/ui';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useWorkspace } from '../../state/workspace.ts';

const backupKey = (projectId: string) => [...CODE_QUERY_KEY, 'backup', projectId] as const;
const SETTINGS_KEY = [...CODE_QUERY_KEY, 'backup-settings'] as const;

const STATE_TONE: Record<CodeProjectBackup['state'], Tone> = {
  ok: 'success',
  failed: 'danger',
  skipped: 'neutral',
  none: 'neutral',
};
const RESTORE_TONE: Record<CodeProjectBackup['restoreCheck']['result'], Tone> = {
  match: 'success',
  drifted: 'warning',
  unreadable: 'danger',
  'not-run': 'neutral',
};

export function BackupsView() {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const { project } = useWorkspace();
  const backup = useQuery({
    queryKey: backupKey(project.id),
    queryFn: ({ signal }) => api.getCodeProjectBackup(project.id, { signal }),
  });
  const check = useMutation({
    mutationFn: () => api.checkCodeProjectBackup(project.id),
    onSuccess: (result) => {
      client.setQueryData(backupKey(project.id), result);
      toast.show({
        title: t(`code.backups.restore.${result.restoreCheck.result}`),
        tone: result.restoreCheck.result === 'match' ? 'success' : 'warning',
      });
    },
    onError: (error) => {
      toast.show({
        title: t('code.backups.checkFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  if (backup.isError) {
    return (
      <EmptyState
        icon="archive"
        title={t('code.backups.unavailable')}
        description={t(`errors.code.${toApiErrorBody(backup.error).code}`)}
      />
    );
  }
  const data = backup.data;
  if (data === undefined) return null;
  return (
    <ScrollArea label={t('code.backups.label')} focusable>
      <Stack gap="4">
        <Text tone="muted">{t('code.backups.intro')}</Text>
        <SettingsSection id="code-backups-state" title={t('code.backups.stateTitle')}>
          <Stack gap="3">
            <div>
              <Badge tone={STATE_TONE[data.state]}>{t(`code.backups.state.${data.state}`)}</Badge>
            </div>
            {data.detail === null ? null : <Text tone="muted">{data.detail}</Text>}
            {data.state !== 'none' && data.lastSuccessAt !== null ? (
              <MetaLine items={[{ id: 'last', label: t('code.backups.lastSuccess'), time: data.lastSuccessAt }]} />
            ) : null}
            <Callout
              tone={RESTORE_TONE[data.restoreCheck.result]}
              title={t(`code.backups.restore.${data.restoreCheck.result}`)}
            >
              {data.restoreCheck.detail ?? t('code.backups.restoreHelp')}
            </Callout>
            {data.bundles.length > 0 ? (
              <div>
                <Button
                  variant="secondary"
                  icon="test"
                  loading={check.isPending}
                  onClick={() => {
                    check.mutate();
                  }}
                >
                  {t('code.backups.check')}
                </Button>
              </div>
            ) : null}
          </Stack>
        </SettingsSection>
        <SettingsSection id="code-backups-bundles" title={t('code.backups.bundlesTitle')}>
          <RowList label={t('code.backups.bundlesTitle')} isEmpty={data.bundles.length === 0}>
            {data.bundles.map((bundle) => (
              <ListRow
                key={bundle.id}
                title={bundle.id}
                titleMono
                meta={[
                  { id: 'created', label: t('code.backups.created'), time: bundle.createdAt },
                  { id: 'size', label: formatBytes(bundle.sizeBytes) },
                  {
                    id: 'refs',
                    label: t(`code.backups.refs.${pluralForm(bundle.refCount)}`, {
                      count: formatCount(bundle.refCount),
                    }),
                  },
                ]}
              />
            ))}
          </RowList>
          {data.bundles.length === 0 ? <Text tone="muted">{t('code.backups.noBundles')}</Text> : null}
        </SettingsSection>
        <BackupSettingsSection />
      </Stack>
    </ScrollArea>
  );
}

/** Server admins only: anyone else's settings read is refused, and the section is not drawn. */
function BackupSettingsSection() {
  const { api } = useServices();
  const settings = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: ({ signal }) => api.getCodeBackupSettings({ signal }),
    retry: false,
  });
  if (settings.data === undefined) return null;
  return <BackupSettingsForm settings={settings.data} />;
}

function BackupSettingsForm({ settings }: { readonly settings: CodeBackupSettings }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const [days, setDays] = useState<number | null>(settings.retentionDays);
  const save = useMutation({
    mutationFn: (retentionDays: number) => api.updateCodeBackupSettings({ retentionDays }),
    onSuccess: (saved) => {
      client.setQueryData(SETTINGS_KEY, saved);
      toast.show({ title: t('code.backups.settingsSaved'), tone: 'success' });
    },
    onError: (error) => {
      toast.show({
        title: t('code.backups.settingsFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const last = settings.lastRun;
  return (
    <SettingsSection
      id="code-backups-settings"
      title={t('code.backups.settingsTitle')}
      description={t('code.backups.settingsDescription')}
    >
      <Stack gap="3">
        <NumberField
          id="code-backups-retention"
          label={t('code.backups.retention')}
          description={t('code.backups.retentionDescription')}
          value={days}
          onChange={setDays}
          min={1}
          max={3650}
        />
        <div>
          <Button
            variant="secondary"
            disabled={days === null || days === settings.retentionDays}
            loading={save.isPending}
            onClick={() => {
              if (days !== null) save.mutate(days);
            }}
          >
            {t('code.backups.saveSettings')}
          </Button>
        </div>
        {last === null ? (
          <Text tone="muted">{t('code.backups.noRunYet')}</Text>
        ) : (
          <MetaLine
            items={[
              { id: 'at', label: t('code.backups.lastRun'), time: last.at },
              { id: 'counts', label: t('code.backups.lastRunCounts', { projects: last.projects, ok: last.ok }) },
              ...(last.failed > 0
                ? [
                    {
                      id: 'failed',
                      label: t(`code.backups.lastRunFailed.${pluralForm(last.failed)}`, {
                        count: formatCount(last.failed),
                      }),
                    },
                  ]
                : []),
              ...(last.skipped > 0
                ? [
                    {
                      id: 'skipped',
                      label: t(`code.backups.lastRunSkipped.${pluralForm(last.skipped)}`, {
                        count: formatCount(last.skipped),
                      }),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Stack>
    </SettingsSection>
  );
}

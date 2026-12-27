/**
 * The project's shared files (A4g.9): each file two or three agents of one feature edit through one shared live copy,
 * with who is on it, the regions they hold (and until when), how far the copy is ahead of the disk, and the typecheck
 * and affected tests that ran after the last change. Agents edit through their co-edit tools; a person joins with
 * "Edit together" (./CoEditPane.tsx, A4g.10). Loaded lazily (./panel.tsx).
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import type { CodeSharedCheck, CodeSharedFile, CodeSharedFileList } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { pluralForm, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  ListRow,
  MetaLine,
  RowList,
  ScrollArea,
  SettingsSection,
  Stack,
  StateView,
  Text,
  type Tone,
} from '@cuckcode/ui';
import { sharedFilesKey } from './keys.ts';
import { useWorkspace } from '../../state/workspace.ts';

const CoEditPane = lazy(() => import('./CoEditPane.tsx').then((module) => ({ default: module.CoEditPane })));

const TONE: Record<CodeSharedCheck['typecheck']['status'], Tone> = {
  passed: 'success',
  failed: 'danger',
  error: 'warning',
  none: 'neutral',
};

function Checks({ file }: { readonly file: CodeSharedFile }) {
  const t = useCopy();
  const check = file.lastCheck;
  if (check === null) return <Text tone="muted">{t(file.checking ? 'coEditing.checking' : 'coEditing.noChecks')}</Text>;
  const tests = check.tests;
  return (
    <RowList label={t('coEditing.checksLabel')}>
      <ListRow
        title={t('coEditing.typecheck')}
        description={check.typecheck.output}
        badges={<Badge tone={TONE[check.typecheck.status]}>{t(`coEditing.status.${check.typecheck.status}`)}</Badge>}
        meta={[{ id: 'revision', label: t('coEditing.covers', { revision: String(check.revision) }) }]}
      />
      <ListRow
        title={t('coEditing.tests')}
        description={
          tests.files === null
            ? t('coEditing.allTests')
            : t(`coEditing.testFiles.${pluralForm(tests.files.length)}`, { count: String(tests.files.length) })
        }
        badges={<Badge tone={TONE[tests.status]}>{t(`coEditing.status.${tests.status}`)}</Badge>}
      />
      {file.checking ? <Text tone="muted">{t('coEditing.checking')}</Text> : null}
    </RowList>
  );
}

function SharedFileCard({ file, onEdit }: { readonly file: CodeSharedFile; readonly onEdit: () => void }) {
  const t = useCopy();
  const behind = file.revision - file.writtenRevision;
  const nameOf = (agentId: string) => file.participants.find((p) => p.agentId === agentId)?.name ?? agentId;
  return (
    <SettingsSection id={`code-shared-${file.path}`} title={t('coEditing.data', { text: file.path })}>
      <Stack gap="3">
        <MetaLine
          items={[
            { id: 'feature', label: t('coEditing.feature', { feature: file.featureId }) },
            { id: 'revision', label: t('coEditing.revision', { revision: String(file.revision) }) },
            {
              id: 'disk',
              label:
                behind > 0
                  ? t(`coEditing.unwritten.${pluralForm(behind)}`, { count: String(behind) })
                  : t('coEditing.written'),
            },
            ...(file.lastCommit === null
              ? []
              : [{ id: 'commit', label: t('coEditing.lastCommit', { sha: file.lastCommit.slice(0, 7) }), mono: true }]),
          ]}
        />
        <RowList label={t('coEditing.agents')}>
          {file.participants.map((p) => (
            <ListRow key={p.agentId} title={p.name} meta={[{ id: 'joined', label: '', time: p.joinedAt }]} />
          ))}
        </RowList>
        <RowList label={t('coEditing.people')} isEmpty={file.people.length === 0} empty={t('coEditing.noPeople')}>
          {file.people.map((person) => (
            <ListRow key={person.id} title={person.name} meta={[{ id: 'joined', label: '', time: person.joinedAt }]} />
          ))}
        </RowList>
        <Button variant="secondary" icon="edit" onClick={onEdit}>
          {t('coEditing.edit.open')}
        </Button>
        <RowList label={t('coEditing.claims')} isEmpty={file.claims.length === 0} empty={t('coEditing.noClaims')}>
          {file.claims.map((claim) => (
            <ListRow
              key={claim.id}
              title={nameOf(claim.agentId)}
              description={claim.note}
              badges={
                <Badge tone="neutral">
                  {t('coEditing.claim', { start: String(claim.startLine), end: String(claim.endLine) })}
                </Badge>
              }
              meta={[{ id: 'until', label: t('coEditing.expires'), time: claim.expiresAt }]}
            />
          ))}
        </RowList>
        <Checks file={file} />
      </Stack>
    </SettingsSection>
  );
}

/** The panel: the open project's shared files. */
export function SharedFilesView() {
  const { project } = useWorkspace();
  return <SharedFilesList projectId={project.id} />;
}

/** One project's shared files, in the four states (loading, empty, error, the list). */
export function SharedFilesList({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery({
    queryKey: sharedFilesKey(projectId),
    queryFn: ({ signal }) => api.listCodeSharedFiles(projectId, { signal }),
    // Every 15 s while its panel is shown, and at once when it is shown again (a hidden panel is paused: no reads).
    refetchInterval: 15_000,
    refetchOnMount: 'always',
  });
  const { refetch } = query;
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <ScrollArea label={t('coEditing.label')} focusable>
      <Stack gap="4">
        <Text tone="muted">{t('coEditing.intro')}</Text>
        <StateView
          state={toAsyncState({ status: query.status, data: query.data, error: query.error }, () => {
            void refetch();
          })}
          label={t('coEditing.listLabel')}
          isEmpty={(list: CodeSharedFileList) => list.data.length === 0}
          empty={{
            icon: 'routePeople',
            title: t('coEditing.empty.title'),
            description: t('coEditing.empty.description'),
          }}
          errorTitle={t('coEditing.errorTitle')}
        >
          {(list) => (
            <Stack gap="4">
              {list.data.map((file) => (
                <SharedFileCard
                  key={file.path}
                  file={file}
                  onEdit={() => {
                    setEditing(file.path);
                  }}
                />
              ))}
              {editing === null ? null : (
                <Suspense fallback={null}>
                  <CoEditPane
                    projectId={projectId}
                    file={{ path: editing }}
                    onClose={() => {
                      setEditing(null);
                    }}
                  />
                </Suspense>
              )}
            </Stack>
          )}
        </StateView>
      </Stack>
    </ScrollArea>
  );
}

/**
 * "Import again"'s "Another coding app on this machine" source, offered only for a project that came from one
 * (./SourcePicker.tsx › `offerHarness`; a new project comes in through Import from other harness,
 * ./HarnessImportDialog.tsx, 2026-12-01): which app (OpenCode, Codex, as the server lists them,
 * `listHarnessImportSources`), then which of its projects. An app that is not here or not built shows why; a project
 * whose folder is gone is listed, not offered.
 */
import { useQuery } from '@tanstack/react-query';
import { type CopyText, Select, Stack, StateView, Text } from '@cuckcode/ui';
import type { HarnessImportSource, HarnessImportSourceId } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';
import type { ImportDraft } from './drafts.ts';

export function HarnessSourceField({
  draft,
  id,
  error,
  onChange,
}: {
  readonly draft: ImportDraft;
  readonly id: string;
  readonly error?: CopyText;
  readonly onChange: (patch: Partial<ImportDraft>) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const sources = useQuery({
    queryKey: [...CODE_QUERY_KEY, 'harness-import-sources'],
    queryFn: ({ signal }) => api.listHarnessImportSources({ signal }),
  });
  return (
    <StateView
      state={toAsyncState(sources, () => void sources.refetch())}
      label={t('code.imports.form.harnessRegion')}
      errorTitle={t('code.imports.form.harnessError')}
      isEmpty={(data) => data.sources.length === 0}
      empty={{ icon: 'routeCode', title: t('code.imports.form.harnessNone') }}
    >
      {(data) => (
        <SourceChoice
          sources={data.sources}
          draft={draft}
          id={id}
          onChange={onChange}
          {...(error === undefined ? {} : { error })}
        />
      )}
    </StateView>
  );
}

function SourceChoice({
  sources,
  draft,
  id,
  error,
  onChange,
}: {
  readonly sources: readonly HarnessImportSource[];
  readonly draft: ImportDraft;
  readonly id: string;
  readonly error?: CopyText;
  readonly onChange: (patch: Partial<ImportDraft>) => void;
}) {
  const t = useCopy();
  const source = sources.find((entry) => entry.id === draft.harness) ?? sources[0];
  if (source === undefined) return null;
  const importable = source.projects.filter((project) => project.importable && project.folderless !== true);
  const gone = source.projects.filter((project) => !project.importable && project.folderless !== true);
  return (
    <Stack gap="2">
      <Select<HarnessImportSourceId>
        id={`${id}-app`}
        label={t('code.imports.form.harnessApp')}
        value={source.id}
        onChange={(harness) => {
          onChange({ harness, harnessProject: '' });
        }}
        options={sources.map((entry) => ({
          value: entry.id,
          label:
            entry.availability.state === 'available'
              ? t('code.imports.form.harnessAppOption', { name: entry.name })
              : t('code.imports.form.harnessAppUnavailable', { name: entry.name }),
        }))}
      />
      {source.availability.state === 'unavailable' ? (
        <Text size="sm" tone="muted">
          {t('code.imports.form.harnessDetail', { detail: source.availability.detail })}
        </Text>
      ) : importable.length === 0 ? (
        <Text size="sm" tone="muted">
          {t('code.imports.form.harnessNoProjects', { name: source.name })}
        </Text>
      ) : (
        <Select<string>
          id={id}
          label={t('code.imports.form.harnessProject')}
          value={draft.harnessProject}
          onChange={(key) => {
            const project = importable.find((entry) => entry.key === key);
            onChange({
              harnessProject: key,
              ...(draft.name === '' && project !== undefined ? { name: project.name } : {}),
            });
          }}
          options={[
            { value: '', label: t('code.imports.form.harnessProjectPlaceholder') },
            ...importable.map((project) => ({
              value: project.key,
              label: t('code.imports.form.harnessProjectOption', {
                name: project.name,
                chats: formatCount(project.chats),
                path: project.path,
              }),
            })),
          ]}
          {...(error === undefined ? {} : { error })}
        />
      )}
      {source.storage === null ? null : (
        <Text size="sm" tone="muted">
          {t('code.imports.form.harnessStorage', { name: source.name, storage: source.storage })}
        </Text>
      )}
      {gone.length === 0 ? null : (
        <Text size="sm" tone="muted">
          {t('code.imports.form.harnessGone', { count: formatCount(gone.length) })}
        </Text>
      )}
    </Stack>
  );
}

/**
 * Where a project comes from (A2d.1, A2d.8): a zip, a folder, a git URL or a folder on the server, and the field for
 * the one chosen. The import form uses it for each project; "Import again" for the update of one. Another coding
 * app's project is offered only to "Import again" of a project that came from one (`offerHarness`): a new one comes in
 * through Import from other harness (./HarnessImportDialog.tsx; 2026-12-01: the one way in).
 */
import { useQuery } from '@tanstack/react-query';
import { Button, type CopyText, FileDropzone, Inline, RadioGroup, Select, Stack, Text, TextField } from '@cuckcode/ui';
import { useServices } from '../../../../app/services.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { formatCount } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import type { ImportDraft } from './drafts.ts';
import { HarnessSourceField } from './HarnessSourceField.tsx';
import { pickFolder } from './pick-folder.ts';

export function SourcePicker({
  draft,
  id,
  error,
  offerHarness = false,
  onChange,
}: {
  readonly draft: ImportDraft;
  readonly id: string;
  readonly error?: CopyText;
  /** Offer another coding app's project (`harness`): only "Import again" of a project that came from one. */
  readonly offerHarness?: boolean;
  readonly onChange: (patch: Partial<ImportDraft>) => void;
}) {
  const t = useCopy();
  return (
    <Stack gap="3">
      <RadioGroup
        id={id}
        label={t('code.imports.form.source')}
        value={draft.kind}
        onChange={(kind) => {
          onChange({ kind });
        }}
        options={[
          { value: 'zip', label: t('code.imports.form.zip'), description: t('code.imports.form.zipDescription') },
          {
            value: 'folder',
            label: t('code.imports.form.folder'),
            description: t('code.imports.form.folderDescription'),
          },
          { value: 'git', label: t('code.imports.form.git'), description: t('code.imports.form.gitDescription') },
          {
            value: 'serverPath',
            label: t('code.imports.form.serverPath'),
            description: t('code.imports.form.serverPathDescription'),
          },
          {
            value: 'workerPath',
            label: t('code.imports.form.workerPath'),
            description: t('code.imports.form.workerPathDescription'),
          },
          ...(offerHarness
            ? [
                {
                  value: 'harness' as const,
                  label: t('code.imports.form.harness'),
                  description: t('code.imports.form.harnessDescription'),
                },
              ]
            : []),
        ]}
      />
      <SourceField draft={draft} id={`${id}-input`} onChange={onChange} {...(error === undefined ? {} : { error })} />
    </Stack>
  );
}

function SourceField({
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
  const errorProps = error === undefined ? {} : { error };
  switch (draft.kind) {
    case 'zip':
      return (
        <Stack gap="1">
          <FileDropzone
            id={id}
            label={t('code.imports.form.zipFile')}
            accept={['.zip', 'application/zip']}
            multiple={false}
            onFiles={(files) => {
              const zip = files[0] ?? null;
              onChange({
                zip,
                ...(draft.name === '' && zip !== null ? { name: zip.name.replace(/\.zip$/i, '') } : {}),
              });
            }}
            {...errorProps}
          />
          {draft.zip === null ? null : <Text size="sm">{draft.zip.name}</Text>}
        </Stack>
      );
    case 'folder':
      return (
        <Stack gap="1">
          <Inline gap="2">
            <Button
              variant="secondary"
              icon="folder"
              onClick={() => {
                void pickFolder().then((folder) => {
                  if (folder !== null) onChange({ folder, ...(draft.name === '' ? { name: folder.name } : {}) });
                });
              }}
            >
              {t('code.imports.form.chooseFolder')}
            </Button>
          </Inline>
          {draft.folder === null ? null : (
            <Text size="sm">
              {t('code.imports.form.folderChosen', {
                count: formatCount(draft.folder.files.length),
                name: draft.folder.name,
              })}
            </Text>
          )}
          {error === undefined ? null : (
            <Text size="sm" tone="danger">
              {error}
            </Text>
          )}
        </Stack>
      );
    case 'git':
      return (
        <TextField
          id={id}
          type="url"
          label={t('code.imports.form.url')}
          value={draft.url}
          onChange={(url) => {
            onChange({ url });
          }}
          autoComplete="off"
          {...errorProps}
        />
      );
    case 'serverPath':
      return (
        <TextField
          id={id}
          label={t('code.imports.form.path')}
          value={draft.path}
          onChange={(value) => {
            onChange({ path: value });
          }}
          autoComplete="off"
          {...errorProps}
        />
      );
    case 'workerPath':
      return <WorkerPathField draft={draft} id={id} onChange={onChange} {...errorProps} />;
    case 'harness':
      return <HarnessSourceField draft={draft} id={id} onChange={onChange} {...errorProps} />;
  }
}

/** The machine (one the person may use at Direct, online) and the folder on it. */
function WorkerPathField({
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
  const machines = useQuery({
    queryKey: [...CODE_QUERY_KEY, 'import-machines'],
    queryFn: ({ signal }) => api.listMachines({ signal }),
  });
  const usable = (machines.data?.machines ?? []).filter(
    (machine) => machine.online && machine.workerEnabled && (machine.level === 'direct' || machine.level === 'full'),
  );
  return (
    <Stack gap="2">
      {usable.length === 0 ? (
        <Text size="sm">{t('code.imports.form.noMachines')}</Text>
      ) : (
        <Select<string>
          id={`${id}-machine`}
          label={t('code.imports.form.machine')}
          value={draft.machineId === '' ? (usable[0]?.id ?? '') : draft.machineId}
          onChange={(machineId) => {
            onChange({ machineId });
          }}
          options={usable.map((machine) => ({
            value: machine.id,
            label: t('code.imports.form.machineOption', { name: machine.name }),
          }))}
        />
      )}
      <TextField
        id={id}
        label={t('code.imports.form.machinePath')}
        value={draft.path}
        onChange={(value) => {
          onChange({
            path: value,
            ...(draft.machineId === '' && usable[0] !== undefined ? { machineId: usable[0].id } : {}),
          });
        }}
        autoComplete="off"
        {...(error === undefined ? {} : { error })}
      />
    </Stack>
  );
}

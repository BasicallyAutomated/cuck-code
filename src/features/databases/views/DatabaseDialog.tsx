/**
 * Add or edit a database (FormDialog; mount it only while open): its name, engine (on add), where it is — a SQLite
 * file's path, or a PostgreSQL database's machine, folder and credential by name (never a password) —, its notes and
 * the projects it is linked to. Saving writes the record, then links and unlinks projects one by one.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type {
  CreateLinkedDatabaseRequest,
  DatabaseEngine,
  Id,
  LinkedDatabase,
  UpdateLinkedDatabaseRequest,
} from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import {
  Callout,
  Combobox,
  FormDialog,
  SegmentedControl,
  Stack,
  TextArea,
  TextField,
  useAnnounce,
  type FormFieldError,
} from '@cuckcode/ui';
import { credentialsQuery, machinesQuery } from '../queries.ts';
import { applyProjectLinks, useDatabasesMutation, writeDatabase } from '../use-databases.ts';
import { projectOptions, useProjectNames } from './project-names.ts';

export interface DatabaseDialogProps {
  /** The database to edit; null adds one. */
  readonly database: LinkedDatabase | null;
  readonly onClose: () => void;
}

interface Draft {
  readonly name: string;
  readonly engine: DatabaseEngine;
  readonly filePath: string;
  readonly machineId: Id | null;
  readonly machineFolder: string;
  readonly credentialName: string | null;
  readonly notes: string;
  readonly projectIds: readonly Id[];
}

const PREFIX = 'database-form';
const fieldId = (key: string) => `${PREFIX}-${key}`;

function draftOf(database: LinkedDatabase | null): Draft {
  return {
    name: database?.name ?? '',
    engine: database?.engine ?? 'postgres',
    filePath: database?.filePath ?? '',
    machineId: database?.machineId ?? null,
    machineFolder: database?.machineFolder ?? '',
    credentialName: database?.credentialName ?? null,
    notes: database?.notes ?? '',
    projectIds: database?.projectIds ?? [],
  };
}

/** The connection fields the draft's engine takes (the other engine's are left out). */
function connection(
  draft: Draft,
): Pick<CreateLinkedDatabaseRequest, 'filePath' | 'machineId' | 'machineFolder' | 'credentialName'> {
  if (draft.engine === 'sqlite') return { filePath: draft.filePath.trim() };
  return {
    ...(draft.machineId === null ? {} : { machineId: draft.machineId }),
    machineFolder: draft.machineFolder.trim(),
    ...(draft.credentialName === null ? {} : { credentialName: draft.credentialName }),
  };
}

export function DatabaseDialog({ database, onClose }: DatabaseDialogProps) {
  const t = useCopy();
  const { api } = useServices();
  const announce = useAnnounce();
  const names = useProjectNames();
  const [draft, setDraft] = useState<Draft>(() => draftOf(database));
  const [shown, setShown] = useState<Readonly<Record<string, CopyText>>>({});
  const postgres = draft.engine === 'postgres';
  const machines = useQuery({ ...machinesQuery(api), enabled: postgres });
  const credentials = useQuery({ ...credentialsQuery(api), enabled: postgres });
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const save = useDatabasesMutation({
    run: async (client, next: Draft) => {
      const body = { name: next.name.trim(), notes: next.notes, ...connection(next) };
      const saved =
        database === null
          ? await client.createLinkedDatabase({ ...body, engine: next.engine } satisfies CreateLinkedDatabaseRequest)
          : await client.updateLinkedDatabase(database.id, body satisfies UpdateLinkedDatabaseRequest);
      return applyProjectLinks(
        saved,
        next.projectIds,
        (id, projectId) => client.linkDatabaseToProject(id, projectId),
        (id, projectId) => client.unlinkDatabaseFromProject(id, projectId),
      );
    },
    onSuccess: (saved, _draft, cache) => {
      writeDatabase(cache, saved);
      announce(t(database === null ? 'databases.dialog.added' : 'databases.dialog.saved', { name: saved.name }));
      onClose();
    },
    failureTitle: 'databases.dialog.failed',
  });

  const validate = (next: Draft): Record<string, CopyText> => {
    const found: Record<string, CopyText> = {};
    if (next.name.trim() === '') found['name'] = t('databases.dialog.nameRequired');
    if (next.engine === 'sqlite') {
      if (next.filePath.trim() === '') found['filePath'] = t('databases.dialog.filePathRequired');
    } else {
      if (next.machineId === null) found['machine'] = t('databases.dialog.machineRequired');
      if (next.machineFolder.trim() === '') found['folder'] = t('databases.dialog.folderRequired');
      if (next.credentialName === null) found['credential'] = t('databases.dialog.credentialRequired');
    }
    return found;
  };
  const errors: readonly FormFieldError[] = Object.entries(shown).map(([key, message]) => ({
    fieldId: fieldId(key),
    message,
  }));
  const credentialItems = credentials.data?.items ?? [];

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        database === null ? t('databases.dialog.addTitle') : t('databases.dialog.editTitle', { name: database.name })
      }
      submitLabel={database === null ? t('databases.dialog.submitAdd') : t('databases.dialog.submitEdit')}
      onSubmit={() => {
        if (save.isPending) return;
        const found = validate(draft);
        setShown(found);
        if (Object.keys(found).length === 0) save.mutate(draft);
      }}
      errors={errors}
      pending={save.isPending}
      size="lg"
    >
      <Stack gap="4">
        <TextField
          id={fieldId('name')}
          label={t('databases.dialog.name')}
          value={draft.name}
          onChange={(value) => {
            set('name', value);
          }}
          required
          autoComplete="off"
          {...(shown['name'] === undefined ? {} : { error: shown['name'] })}
        />
        {database === null ? (
          <SegmentedControl<DatabaseEngine>
            label={t('databases.dialog.engine')}
            value={draft.engine}
            options={[
              { value: 'postgres', label: t('databases.engine.postgres') },
              { value: 'sqlite', label: t('databases.engine.sqlite') },
            ]}
            onChange={(value) => {
              set('engine', value);
              setShown({});
            }}
          />
        ) : null}
        {postgres ? (
          <>
            <Callout tone="warning" icon="security">
              {t('databases.dialog.selectOnly')}
            </Callout>
            <Combobox
              id={fieldId('machine')}
              label={t('databases.dialog.machine')}
              description={t('databases.dialog.machineHint')}
              options={(machines.data?.machines ?? []).map((machine) => ({
                value: machine.id,
                label: machine.name,
                detail: `${machine.os} · ${machine.arch}`,
              }))}
              loading={machines.isPending}
              emptyLabel={t('databases.dialog.noMachines')}
              value={draft.machineId}
              onChange={(value) => {
                set('machineId', value);
              }}
              required
              {...(shown['machine'] === undefined ? {} : { error: shown['machine'] })}
            />
            <TextField
              id={fieldId('folder')}
              label={t('databases.dialog.folder')}
              description={t('databases.dialog.folderHint')}
              value={draft.machineFolder}
              onChange={(value) => {
                set('machineFolder', value);
              }}
              required
              autoComplete="off"
              {...(shown['folder'] === undefined ? {} : { error: shown['folder'] })}
            />
            <Combobox
              id={fieldId('credential')}
              label={t('databases.dialog.credential')}
              description={
                credentials.isSuccess && credentialItems.length === 0
                  ? t('databases.dialog.noCredentials')
                  : t('databases.dialog.credentialHint')
              }
              options={credentialItems.map((credential) => ({ value: credential.name, label: credential.name }))}
              loading={credentials.isPending}
              value={draft.credentialName}
              onChange={(value) => {
                set('credentialName', value);
              }}
              required
              {...(shown['credential'] === undefined ? {} : { error: shown['credential'] })}
            />
          </>
        ) : (
          <TextField
            id={fieldId('filePath')}
            label={t('databases.dialog.filePath')}
            description={t('databases.dialog.filePathHint')}
            value={draft.filePath}
            onChange={(value) => {
              set('filePath', value);
            }}
            required
            autoComplete="off"
            {...(shown['filePath'] === undefined ? {} : { error: shown['filePath'] })}
          />
        )}
        <TextArea
          id={fieldId('notes')}
          label={t('databases.dialog.notes')}
          description={t('databases.dialog.notesHint')}
          value={draft.notes}
          onChange={(value) => {
            set('notes', value);
          }}
          rows={4}
        />
        <Combobox
          id={fieldId('projects')}
          multiple
          closeOnPick
          label={t('databases.dialog.projects')}
          description={t('databases.dialog.projectsHint')}
          options={projectOptions(names, draft.projectIds, t('databases.unknownProject'))}
          emptyLabel={t('databases.dialog.projectsEmpty')}
          value={draft.projectIds}
          onChange={(value) => {
            set('projectIds', value);
          }}
        />
      </Stack>
    </FormDialog>
  );
}

/**
 * Add or edit a deployment (FormDialog; mount it only while open): on add, which of the deploy desk's targets it is;
 * then its address, its notes and the projects it is linked to. Saving writes the record, then links and unlinks
 * projects one by one.
 */
import { useState } from 'react';
import type { DeployTargetChoice, Id, LinkedDeployment } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { Combobox, FormDialog, Stack, Text, TextArea, TextField, useAnnounce, type FormFieldError } from '@cuckcode/ui';
import { applyProjectLinks, useDatabasesMutation, writeDeployment } from '../use-databases.ts';
import { projectOptions, useProjectNames } from './project-names.ts';

export interface DeploymentDialogProps {
  /** The deployment to edit; null adds one. */
  readonly deployment: LinkedDeployment | null;
  /** The deploy desk's targets (add: the ones not listed yet are offered). */
  readonly targets: readonly DeployTargetChoice[];
  readonly onClose: () => void;
}

interface Draft {
  readonly targetId: string | null;
  readonly url: string;
  readonly notes: string;
  readonly projectIds: readonly Id[];
}

const PREFIX = 'deployment-form';
const fieldId = (key: string) => `${PREFIX}-${key}`;
const WEB_ADDRESS = /^https?:\/\/\S+$/i;

export function DeploymentDialog({ deployment, targets, onClose }: DeploymentDialogProps) {
  const t = useCopy();
  const announce = useAnnounce();
  const names = useProjectNames();
  const [draft, setDraft] = useState<Draft>(() => ({
    targetId: deployment?.targetId ?? null,
    url: deployment?.url ?? '',
    notes: deployment?.notes ?? '',
    projectIds: deployment?.projectIds ?? [],
  }));
  const [shown, setShown] = useState<Readonly<Record<string, CopyText>>>({});
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const open = targets.filter((target) => !target.linked);

  const save = useDatabasesMutation({
    run: async (client, next: Draft) => {
      const url = next.url.trim() === '' ? null : next.url.trim();
      const saved =
        deployment === null
          ? await client.createLinkedDeployment({ targetId: next.targetId ?? '', url, notes: next.notes })
          : await client.updateLinkedDeployment(deployment.id, { url, notes: next.notes });
      return applyProjectLinks(
        saved,
        next.projectIds,
        (id, projectId) => client.linkDeploymentToProject(id, projectId),
        (id, projectId) => client.unlinkDeploymentFromProject(id, projectId),
      );
    },
    onSuccess: (saved, _draft, cache) => {
      writeDeployment(cache, saved);
      announce(t(deployment === null ? 'databases.dialog.added' : 'databases.dialog.saved', { name: saved.name }));
      onClose();
    },
    failureTitle: 'databases.dialog.failed',
  });

  const validate = (next: Draft): Record<string, CopyText> => {
    const found: Record<string, CopyText> = {};
    if (deployment === null && next.targetId === null)
      found['target'] = t('databases.deployments.dialog.targetRequired');
    if (next.url.trim() !== '' && !WEB_ADDRESS.test(next.url.trim()))
      found['url'] = t('databases.deployments.dialog.urlInvalid');
    return found;
  };
  const errors: readonly FormFieldError[] = Object.entries(shown).map(([key, message]) => ({
    fieldId: fieldId(key),
    message,
  }));

  return (
    <FormDialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      title={
        deployment === null
          ? t('databases.deployments.dialog.addTitle')
          : t('databases.deployments.dialog.editTitle', { name: deployment.name })
      }
      submitLabel={deployment === null ? t('databases.deployments.add') : t('databases.dialog.submitEdit')}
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
        {deployment === null ? (
          open.length === 0 ? (
            <Text tone="muted">{t('databases.deployments.dialog.noTargets')}</Text>
          ) : (
            <Combobox
              id={fieldId('target')}
              label={t('databases.deployments.dialog.target')}
              options={open.map((target) => ({ value: target.id, label: target.name, detail: target.id }))}
              value={draft.targetId}
              onChange={(value) => {
                set('targetId', value);
              }}
              required
              {...(shown['target'] === undefined ? {} : { error: shown['target'] })}
            />
          )
        ) : null}
        <TextField
          id={fieldId('url')}
          type="url"
          label={t('databases.deployments.dialog.url')}
          description={t('databases.deployments.dialog.urlHint')}
          value={draft.url}
          onChange={(value) => {
            set('url', value);
          }}
          autoComplete="off"
          {...(shown['url'] === undefined ? {} : { error: shown['url'] })}
        />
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

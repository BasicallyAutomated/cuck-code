/**
 * Editing one shared file together (A4g.10): the editor on the shared copy, with the people on the file and their
 * cursors, the regions agents hold, the checks after the last change and Save. A dialog over the Code tab, so the
 * editor has room and the file tree's own editor (and its disk saves) stay out of it: while a file is shared its copy is
 * the only way it reaches the disk. The behaviour is `Collab` (packages/ui/src/Code/CodeEditor/collab.ts); this file
 * only wires it to the api and draws what it reports.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import type { CodeSharedCheck, CodeSharedFile } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Callout,
  CodeEditor,
  Dialog,
  Inline,
  languageForPath,
  ListRow,
  MetaLine,
  RowList,
  Stack,
  Text,
  type Tone,
} from '@cuckcode/ui';
import type { CollabSnapshot } from '@cuckcode/ui/code';
import { Collab } from '@cuckcode/ui/internal/Code/CodeEditor/collab.ts';
import styles from './CoEditPane.module.css';
import { sharedFilesKey } from './keys.ts';
import { coEditApi, type CoEditExtra } from './people-api.ts';

const CHECK_TONE: Record<CodeSharedCheck['typecheck']['status'], Tone> = {
  passed: 'success',
  failed: 'danger',
  error: 'warning',
  none: 'neutral',
};

export interface CoEditPaneProps {
  readonly projectId: string;
  readonly file: Pick<CodeSharedFile, 'path'>;
  readonly onClose: () => void;
}

export function CoEditPane({ projectId, file, onClose }: CoEditPaneProps) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const [snapshot, setSnapshot] = useState<CollabSnapshot<CoEditExtra> | null>(null);
  const [saved, setSaved] = useState<{ readonly revision: number } | 'failed' | null>(null);
  const collab = useMemo(
    () =>
      new Collab<CoEditExtra>({
        api: coEditApi(api, projectId, file.path),
        hints: (listener) =>
          api.subscribe((event) => {
            if (event.type === 'resource.changed' && event.resource === `code-coedit:${projectId}`) listener();
          }),
        onSnapshot: setSnapshot,
        claimedMessage: 'held',
      }),
    [api, projectId, file.path],
  );
  // The list the panel shows is the same copy: ask it again when this one is closed.
  useEffect(
    () => () => {
      void client.invalidateQueries({ queryKey: sharedFilesKey(projectId) });
    },
    [client, projectId],
  );
  const answer = snapshot?.answer ?? null;
  const save = (): void => {
    api
      .writeCodeSharedFile(projectId, { path: file.path })
      .then((written) => {
        setSaved({ revision: written.revision });
      })
      .catch(() => {
        setSaved('failed');
      });
  };
  const status = snapshot?.status ?? 'connecting';
  const refusal = snapshot?.refused ?? null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('coEditing.edit.title', { path: file.path })}
      description={t('coEditing.edit.description')}
      size="full"
      footer={
        <Inline gap="2" wrap>
          <Button variant="primary" icon="download" onClick={save} disabled={answer === null}>
            {t('coEditing.edit.save')}
          </Button>
          <Button variant="secondary" onClick={onClose}>
            {t('coEditing.edit.close')}
          </Button>
        </Inline>
      }
    >
      <Stack gap="3">
        <Inline gap="2" wrap>
          <Badge tone={status === 'live' ? 'success' : 'neutral'}>{t(`coEditing.edit.${status}`)}</Badge>
          {snapshot?.unsent === true ? <Text tone="muted">{t('coEditing.edit.sending')}</Text> : null}
          {answer === null ? null : (
            <MetaLine
              items={[
                {
                  id: 'revision',
                  label: t('coEditing.edit.behind', {
                    revision: String(answer.revision),
                    written: String(answer.extra.writtenRevision),
                  }),
                },
              ]}
            />
          )}
        </Inline>
        <RowList
          label={t('coEditing.edit.peopleLabel')}
          isEmpty={(answer?.extra.people ?? []).length === 0}
          empty={t('coEditing.noPeople')}
        >
          {(answer?.extra.people ?? []).map((person) => (
            <ListRow
              key={person.id}
              title={person.id === answer?.you ? t('coEditing.you', { name: person.name }) : person.name}
            />
          ))}
        </RowList>
        <RowList
          label={t('coEditing.edit.claimsLabel')}
          isEmpty={(answer?.claims ?? []).length === 0}
          empty={t('coEditing.noClaims')}
        >
          {(answer?.claims ?? []).map((claim) => (
            <ListRow key={claim.id} title={claim.label} />
          ))}
        </RowList>
        {refusal === null ? null : (
          <Callout tone="danger">
            {t(refusal.startsWith('held') ? 'coEditing.edit.held' : 'coEditing.edit.refused')}
          </Callout>
        )}
        {saved === null ? null : (
          <Callout tone={saved === 'failed' ? 'danger' : 'success'}>
            {saved === 'failed'
              ? t('coEditing.edit.saveFailed')
              : t('coEditing.edit.saved', { revision: String(saved.revision) })}
          </Callout>
        )}
        <div className={styles['editor']}>
          <CodeEditor
            label={t('coEditing.edit.editorLabel', { path: file.path })}
            value=""
            documentKey={`shared:${file.path}`}
            language={languageForPath(file.path)}
            collab={collab}
            onSave={save}
          />
        </div>
        {answer?.extra.lastCheck == null ? null : (
          <RowList label={t('coEditing.checksLabel')}>
            <ListRow
              title={t('coEditing.typecheck')}
              badges={
                <Badge tone={CHECK_TONE[answer.extra.lastCheck.typecheck.status]}>
                  {t(`coEditing.status.${answer.extra.lastCheck.typecheck.status}`)}
                </Badge>
              }
            />
            <ListRow
              title={t('coEditing.tests')}
              badges={
                <Badge tone={CHECK_TONE[answer.extra.lastCheck.tests.status]}>
                  {t(`coEditing.status.${answer.extra.lastCheck.tests.status}`)}
                </Badge>
              }
            />
          </RowList>
        )}
      </Stack>
    </Dialog>
  );
}

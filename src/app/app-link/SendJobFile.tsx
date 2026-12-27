/**
 * P.5, "Send to the job's files": from a linked project's row (Settings › Hub connection) the person names a file of
 * the project (chosen in a file tree, JobFilePicker) and sends it to the linked Launch Site job's files at the hub. The hub's gates decide; a refusal (no
 * `files.upload` on the job, an archived job, a frozen link, a file type its upload rules refuse) is shown as what it
 * is, with the hub's reason, not as a failure of this app (contract: AppLinkJobFileSent).
 */
import { useState } from 'react';
import type { AppLinkJobFileSent, Id } from '../../api/contract/index.ts';
import { useCopy, type CopyKey } from '../../copy/index.ts';
import { Button, Dialog, Inline, Stack, Text, useToast } from '@cuckcode/ui';
import { JobFilePicker } from './JobFilePicker.tsx';
import { useAppLinkSendFile } from './use-app-link.ts';

/** The hub's refusal codes this screen has words for; any other is shown with its code. */
const REFUSALS = [
  'files-not-permitted',
  'job-archived',
  'link-frozen',
  'not-linked',
  'no-such-transfer',
  'file-refused',
  'plugin-off',
  'transfer-in-flight',
] as const;
type KnownRefusal = (typeof REFUSALS)[number];
const isKnown = (code: string): code is KnownRefusal => (REFUSALS as readonly string[]).includes(code);

export function SendJobFile({
  projectId,
  projectName,
  dataFolder,
  open,
  onClose,
}: {
  readonly projectId: Id;
  readonly projectName: string;
  /** The install's project data folder (the project's job answer); the picker greys it out. */
  readonly dataFolder?: string;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const toast = useToast();
  const send = useAppLinkSendFile(projectId);
  const [path, setPath] = useState('');
  const [refused, setRefused] = useState<string | null>(null);
  // The hub said this person may not add files to the job: they may ask its file manager to take the file instead.
  const [canAsk, setCanAsk] = useState(false);
  const close = () => {
    setRefused(null);
    setCanAsk(false);
    onClose();
  };
  const submit = (offer = false) => {
    setRefused(null);
    setCanAsk(false);
    send.mutate(
      { path: path.trim(), ...(offer ? { offer: true } : {}) },
      {
        onSuccess: (answer: AppLinkJobFileSent) => {
          if (!answer.sent) {
            setCanAsk(!offer && answer.refusal === 'files-not-permitted');
            setRefused(
              isKnown(answer.refusal)
                ? t(`appLink.jobs.files.refused.${answer.refusal}` satisfies CopyKey)
                : t('appLink.jobs.files.refused.other', { code: answer.refusal }),
            );
            return;
          }
          toast.show({
            title: answer.placement === 'placed' ? t('appLink.jobs.files.done') : t('appLink.jobs.files.offered'),
            description: t(
              answer.placement === 'placed'
                ? 'appLink.jobs.files.doneDescription'
                : 'appLink.jobs.files.offeredDescription',
              { path: answer.path },
            ),
            tone: 'success',
          });
          setPath('');
          close();
        },
      },
    );
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={t('appLink.jobs.files.title', { project: projectName })}
      description={t('appLink.jobs.files.description')}
      size="md"
    >
      <Stack gap="3">
        <JobFilePicker
          projectId={projectId}
          {...(dataFolder === undefined ? {} : { dataFolder })}
          selected={path === '' ? null : path}
          onSelect={setPath}
        />
        {refused === null ? null : (
          <div role="alert">
            <Text weight="semibold">{t('appLink.jobs.files.refused.title')}</Text>
            <Text>{refused}</Text>
            {canAsk ? <Text tone="muted">{t('appLink.jobs.files.askManagerHint')}</Text> : null}
          </div>
        )}
        <Inline gap="2" justify="end">
          <Button variant="ghost" onClick={close}>
            {t('appLink.jobs.files.cancel')}
          </Button>
          {canAsk ? (
            <Button
              variant="secondary"
              loading={send.isPending}
              disabled={path.trim() === ''}
              onClick={() => {
                submit(true);
              }}
            >
              {t('appLink.jobs.files.askManager')}
            </Button>
          ) : null}
          <Button
            variant="primary"
            loading={send.isPending}
            disabled={path.trim() === ''}
            onClick={() => {
              submit();
            }}
          >
            {t('appLink.jobs.files.send')}
          </Button>
        </Inline>
      </Stack>
    </Dialog>
  );
}

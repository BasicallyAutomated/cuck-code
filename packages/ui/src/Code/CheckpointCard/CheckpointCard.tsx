/**
 * CheckpointCard — a snapshot the agent took before changing files (a `checkpoint` part; props: ../../types.ts): a
 * PartCard with its label, how many files it holds and when it was saved (and restored), the file list behind a
 * Disclosure, and Restore. Restoring overwrites files, so it asks first (ConfirmDialog: focus starts on Cancel); the
 * card's `busy` keeps the button waiting while the restore is sent. Once restored, the status says so and Restore
 * stays available (a checkpoint can be restored again).
 */
import { useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { ActionSpec, CheckpointCardProps, MetaItem, StatusSpec } from '../../types.ts';
import { ConfirmDialog } from '../../ConfirmDialog/ConfirmDialog.tsx';
import { Disclosure } from '../../Disclosure/Disclosure.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { PartCard } from '../PartCard/PartCard.tsx';
import styles from './CheckpointCard.module.css';

export function CheckpointCard({ part, onAction, busy = false }: CheckpointCardProps) {
  const [confirming, setConfirming] = useState(false);
  const restored = part.restoredAt !== null;
  const count = part.files.length;
  const status: StatusSpec = restored
    ? { tone: 'success', label: t('ui.code.parts.checkpoint.status.restored') }
    : { tone: 'neutral', label: t('ui.code.parts.checkpoint.status.saved') };
  const meta: MetaItem[] = [
    { id: 'files', label: t(`ui.code.parts.checkpoint.files.${pluralForm(count)}`, { count: formatCount(count) }) },
    { id: 'created', label: t('ui.code.parts.checkpoint.created'), time: part.createdAt },
    ...(part.restoredAt === null
      ? []
      : [{ id: 'restored', label: t('ui.code.parts.checkpoint.restoredAt'), time: part.restoredAt }]),
  ];
  const actions: ActionSpec[] =
    onAction === undefined
      ? []
      : [
          {
            id: 'restore',
            label: t('ui.code.parts.checkpoint.restore'),
            icon: 'checkpoint',
            ...(busy ? { loading: true } : {}),
            onSelect: () => {
              setConfirming(true);
            },
          },
        ];

  return (
    <>
      <PartCard
        icon="checkpoint"
        kind={t('ui.code.parts.kind.checkpoint')}
        subject={part.label}
        status={status}
        meta={meta}
        actions={actions}
      >
        {count === 0 ? null : (
          <Disclosure
            showLabel={t('ui.code.parts.checkpoint.showFiles')}
            hideLabel={t('ui.code.parts.checkpoint.hideFiles')}
            lazy
          >
            <ul className={styles['files']} aria-label={t('ui.code.parts.checkpoint.fileList')}>
              {part.files.map((file) => (
                <li key={file} className={styles['file']}>
                  {file}
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
      </PartCard>
      {onAction === undefined ? null : (
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={t('ui.code.parts.checkpoint.confirmTitle')}
          description={t('ui.code.parts.checkpoint.confirmDescription')}
          confirmLabel={t('ui.code.parts.checkpoint.confirmLabel')}
          tone="danger"
          onConfirm={() => {
            onAction({ kind: 'restore', checkpointId: part.checkpointId });
          }}
        />
      )}
    </>
  );
}

/**
 * FileEditCard — one file the agent changes (a `file_edit` part; props: ../../types.ts). A PartCard with the path in
 * the mono face, what the edit does (a new file, a change, a deletion), its one-line summary and DiffStat, then the
 * hunks (DiffHunks). While the edit waits for review (`pending`, the attention edge) each hunk has Accept and Reject
 * and the card has Accept all and Reject all; "Review" opens the whole file's DiffView through `onOpenDiff`. Every
 * decision is one `edit` action: the whole edit (`decision`) or one hunk (`hunks: [{ index, decision }]`); a hunk's
 * Reject first asks for a short note for the agent (optional), sent as that hunk's `comment`.
 *
 * Applied with some hunks rejected, the status says "Partly applied". `busy` disables the decisions while one is
 * being sent.
 */
import { t } from '../../adapters/strings.ts';
import type { FileEditPart } from '../../contract/app-contract.generated.ts';
import type { ActionSpec, FileEditCardProps, StatusSpec } from '../../types.ts';
import { Text } from '../../Text/Text.tsx';
import { DiffHunks } from '../DiffHunks/DiffHunks.tsx';
import { countDiffLines } from '../DiffHunks/diff-lines.ts';
import { DiffStat } from '../DiffStat/DiffStat.tsx';
import { PartCard } from '../PartCard/PartCard.tsx';
import styles from './FileEditCard.module.css';

function editStatus(part: FileEditPart): StatusSpec {
  switch (part.status) {
    case 'pending':
      return { tone: 'accent', label: t('ui.code.parts.fileEdit.status.pending') };
    case 'rejected':
      return { tone: 'neutral', label: t('ui.code.parts.fileEdit.status.rejected') };
    case 'applied':
      return part.hunks.some((hunk) => hunk.decision === 'rejected')
        ? { tone: 'success', label: t('ui.code.parts.fileEdit.status.partial') }
        : { tone: 'success', label: t('ui.code.parts.fileEdit.status.applied') };
  }
}

export function FileEditCard({ part, onAction, busy = false, onOpenDiff }: FileEditCardProps) {
  const pending = part.status === 'pending';
  const decide = pending && onAction !== undefined ? onAction : undefined;
  const { added, removed } = countDiffLines(part.hunks);
  const actions: ActionSpec[] = [
    ...(decide === undefined
      ? []
      : [
          {
            id: 'accept',
            label: t('ui.code.parts.fileEdit.acceptAll'),
            icon: 'check',
            variant: 'primary',
            ...(busy ? { disabled: true } : {}),
            onSelect: () => {
              decide({ kind: 'edit', editId: part.id, decision: 'accept' });
            },
          } satisfies ActionSpec,
          {
            id: 'reject',
            label: t('ui.code.parts.fileEdit.rejectAll'),
            icon: 'close',
            ...(busy ? { disabled: true } : {}),
            onSelect: () => {
              decide({ kind: 'edit', editId: part.id, decision: 'reject' });
            },
          } satisfies ActionSpec,
        ]),
    ...(onOpenDiff === undefined
      ? []
      : [{ id: 'review', label: t('ui.code.parts.fileEdit.review'), icon: 'diff', onSelect: onOpenDiff } as const]),
  ];

  return (
    <PartCard
      icon="diff"
      kind={t('ui.code.parts.kind.file_edit')}
      subject={part.path}
      mono
      status={editStatus(part)}
      meta={[{ id: 'action', label: t(`ui.code.parts.fileEdit.action.${part.action}`) }]}
      actions={actions}
      emphasis={pending ? 'attention' : 'default'}
    >
      <div className={styles['summary']}>
        {part.summary === '' ? null : (
          <Text as="p" size="sm">
            {part.summary}
          </Text>
        )}
        <DiffStat added={added} removed={removed} />
      </div>
      {part.hunks.length === 0 ? null : (
        <DiffHunks
          label={t('ui.code.parts.fileEdit.hunks', { path: part.path })}
          hunks={part.hunks}
          disabled={busy}
          {...(decide === undefined
            ? {}
            : {
                askNote: true,
                onHunkDecision: (index: number, decision: 'accepted' | 'rejected', note?: string) => {
                  const hunk = note === undefined ? { index, decision } : { index, decision, comment: note };
                  decide({ kind: 'edit', editId: part.id, hunks: [hunk] });
                },
              })}
        />
      )}
    </PartCard>
  );
}

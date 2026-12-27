/**
 * The question a wipe asks when a tree holds work (devices D6): save the work to the canonical repository first, or
 * discard it. Save is chosen at the start (the choice that loses nothing); Cancel wipes nothing. Mount it while open.
 */
import { FormDialog, RadioGroup } from '@cuckcode/ui';
import { useState } from 'react';
import type { WipeMode } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { formatCount } from '../shell/index.ts';

/** What the dialog says about the trees in question: one tree's counts (null: unknown), or how many trees. */
export type WipeChoiceSubject =
  | { readonly kind: 'one'; readonly dirtyFiles: number | null; readonly ahead: number | null }
  | { readonly kind: 'many'; readonly count: number };

export interface WipeChoiceDialogProps {
  readonly subject: WipeChoiceSubject;
  readonly pending: boolean;
  readonly onChoose: (mode: WipeMode) => void;
  readonly onClose: () => void;
}

export function WipeChoiceDialog({ subject, pending, onChoose, onClose }: WipeChoiceDialogProps) {
  const t = useCopy();
  const [mode, setMode] = useState<WipeMode>('save');
  const description =
    subject.kind === 'many'
      ? t('worktrees.choice.descriptionMany', { count: formatCount(subject.count) })
      : subject.dirtyFiles === null || subject.ahead === null
        ? t('worktrees.choice.descriptionUnknown')
        : t('worktrees.choice.description', {
            dirty: formatCount(subject.dirtyFiles),
            ahead: formatCount(subject.ahead),
          });
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={subject.kind === 'many' ? t('worktrees.choice.titleMany') : t('worktrees.choice.title')}
      description={description}
      submitLabel={t('worktrees.choice.submit')}
      tone="danger"
      pending={pending}
      onSubmit={() => {
        onChoose(mode);
      }}
    >
      <RadioGroup<WipeMode>
        label={t('worktrees.choice.label')}
        value={mode}
        onChange={setMode}
        options={[
          { value: 'save', label: t('worktrees.choice.save'), description: t('worktrees.choice.saveHint') },
          { value: 'discard', label: t('worktrees.choice.discard'), description: t('worktrees.choice.discardHint') },
        ]}
      />
    </FormDialog>
  );
}

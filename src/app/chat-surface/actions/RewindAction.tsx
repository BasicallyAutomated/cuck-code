/**
 * A reply's "rewind to before this turn" (A2.16), asked the way Claude Code's `/rewind` asks (2026-12-02): the
 * conversation only (chosen first), the conversation and the files, or the files only, or Cancel. The two choices
 * with the files need the turn's checkpoint: without one they stay in the list, unavailable, saying why (Claude
 * Code's turns and projectless chats take none). While a reply runs, the rewind stops it first and says so.
 * `RewindDialog` is the same question on its own: a message's Edit and Resend ask it (with their own words, and without
 * "Files only") when the turns they take back changed files (./resend-flow.tsx).
 */
import { useId, useState } from 'react';
import { FormDialog, IconButton, RadioGroup, Text } from '@cuckcode/ui';
import type { CodeRewindRestore } from '../../../api/contract/index.ts';
import { CODE_REWIND_RESTORES } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';

const LABEL = {
  conversation: ['chatSurface.rewind.conversation', 'chatSurface.rewind.conversationHelp'],
  conversation_and_files: ['chatSurface.rewind.both', 'chatSurface.rewind.bothHelp'],
  files: ['chatSurface.rewind.files', 'chatSurface.rewind.filesHelp'],
} as const;

/** The rewind question as a dialog: what goes back, "Conversation only" chosen each time it opens. */
export function RewindDialog({
  open,
  onOpenChange,
  onRewind,
  checkpointed,
  running,
  choices = CODE_REWIND_RESTORES,
  title,
  description,
  submitLabel,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRewind: (restore: CodeRewindRestore) => Promise<void>;
  /** The turn took a checkpoint of the files (else only the conversation can go back). */
  readonly checkpointed: boolean;
  /** A reply runs now: the rewind stops it first. */
  readonly running: boolean;
  /** The choices offered, in order (all three by default). */
  readonly choices?: readonly CodeRewindRestore[];
  /** The dialog's own words (the rewind's by default). */
  readonly title?: CopyText;
  readonly description?: CopyText;
  readonly submitLabel?: CopyText;
}) {
  const t = useCopy();
  const id = useId();
  const [restore, setRestore] = useState<CodeRewindRestore>('conversation');
  const [pending, setPending] = useState(false);
  // Each time it opens, the conversation only is chosen again (set while rendering: no effect, no flash).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setRestore('conversation');
  }
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title ?? t('chatSurface.rewind.title')}
      description={description ?? t('chatSurface.rewind.description')}
      submitLabel={submitLabel ?? t('chatSurface.rewind.confirm')}
      tone="danger"
      size="sm"
      pending={pending}
      onSubmit={() => {
        setPending(true);
        void onRewind(restore).finally(() => {
          setPending(false);
          onOpenChange(false);
        });
      }}
    >
      <RadioGroup<CodeRewindRestore>
        id={`${id}-restore`}
        label={t('chatSurface.rewind.choices')}
        value={restore}
        onChange={setRestore}
        options={choices.map((value) => {
          const unavailable = value !== 'conversation' && !checkpointed;
          return {
            value,
            label: t(LABEL[value][0]),
            description: unavailable ? t('chatSurface.rewind.noCheckpoint') : t(LABEL[value][1]),
            ...(unavailable ? { disabled: true } : {}),
          };
        })}
      />
      {running ? (
        <Text tone="muted" size="sm">
          {t('chatSurface.rewind.whileRunning')}
        </Text>
      ) : null}
    </FormDialog>
  );
}

export function RewindAction({
  onRewind,
  checkpointed,
  running,
}: {
  readonly onRewind: (restore: CodeRewindRestore) => Promise<void>;
  /** The turn took a checkpoint of the files (else only the conversation can go back). */
  readonly checkpointed: boolean;
  /** A reply runs now: the rewind stops it first. */
  readonly running: boolean;
}) {
  const t = useCopy();
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        icon="history"
        variant="ghost"
        size="sm"
        label={t('chatSurface.rewind.action')}
        onClick={() => {
          setOpen(true);
        }}
      />
      <RewindDialog
        open={open}
        onOpenChange={setOpen}
        onRewind={onRewind}
        checkpointed={checkpointed}
        running={running}
      />
    </>
  );
}

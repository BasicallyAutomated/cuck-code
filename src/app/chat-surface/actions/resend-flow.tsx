/**
 * Sending the person's words again from where they were (a message's Resend, and an edit's Send), asking what it
 * must: when the turns it takes back changed files, whether the files go back too (the rewind's own question, "Files
 * only" left out: the words are sent either way); else, while a turn runs, whether to stop it. Otherwise it goes at
 * once, the conversation only. Files are never put back unasked.
 */
import { useState, type ReactNode } from 'react';
import { ConfirmDialog } from '@cuckcode/ui';
import type { CodeRewindRestore } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { RewindDialog } from './RewindAction.tsx';
import type { MessageControls } from './controls.ts';

const CHOICES: readonly CodeRewindRestore[] = ['conversation', 'conversation_and_files'];

interface Asked {
  readonly kind: 'files' | 'stop';
  readonly messageId: string;
  readonly content: string;
  readonly checkpointed: boolean;
}

export interface ResendFlow {
  /** Sends `content` from before the person's words `messageId`, asking first when it must. */
  readonly request: (messageId: string, content: string) => void;
  /** Its questions (render once, anywhere). */
  readonly dialogs: ReactNode;
}

/** `onSent`: the words went (never after a refusal or a Cancel). */
export function useResendFlow(controls: MessageControls, running: boolean, onSent?: () => void): ResendFlow {
  const t = useCopy();
  const [asked, setAsked] = useState<Asked | null>(null);
  const go = async (messageId: string, content: string, restore: CodeRewindRestore): Promise<void> => {
    if (await controls.resend(messageId, content, restore)) onSent?.();
  };
  const close = (open: boolean): void => {
    if (!open) setAsked(null);
  };
  return {
    request: (messageId, content) => {
      const files = controls.filesAt(messageId);
      if (files.changed) setAsked({ kind: 'files', messageId, content, checkpointed: files.checkpointed });
      else if (running) setAsked({ kind: 'stop', messageId, content, checkpointed: false });
      else void go(messageId, content, 'conversation');
    },
    dialogs: (
      <>
        <RewindDialog
          open={asked?.kind === 'files'}
          onOpenChange={close}
          checkpointed={asked?.checkpointed ?? false}
          running={running}
          choices={CHOICES}
          title={t('chatSurface.message.resendFrom.title')}
          description={t('chatSurface.message.resendFrom.description')}
          submitLabel={t('chatSurface.message.resendFrom.confirm')}
          onRewind={(restore) => (asked === null ? Promise.resolve() : go(asked.messageId, asked.content, restore))}
        />
        <ConfirmDialog
          open={asked?.kind === 'stop'}
          onOpenChange={close}
          title={t('chatSurface.message.resendRunning.title')}
          description={t('chatSurface.message.resendRunning.description')}
          confirmLabel={t('chatSurface.message.resendRunning.confirm')}
          onConfirm={() => (asked === null ? Promise.resolve() : go(asked.messageId, asked.content, 'conversation'))}
        />
      </>
    ),
  };
}

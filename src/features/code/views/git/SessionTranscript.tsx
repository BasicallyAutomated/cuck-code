/**
 * The transcript of one agent session, read-only, in a dialog (A2.30: blame opens the session that wrote a line).
 * Its messages come from `listCodeSessionMessages` (or whatever the caller loads them with); the agent's parts are
 * drawn by AgentPartView with no actions, so nothing in an old session can be answered, restored or stopped from
 * here: it is the record, not the session.
 */
import { useEffect, useState } from 'react';
import type { ApiErrorBody, Id, Message } from '../../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { AgentPartView, Dialog, EmptyState, ErrorState, ScrollArea, Skeleton, Stack, Text } from '@cuckcode/ui';
import { MessageFrame } from '@cuckcode/chat-ui';
import { CompactionDivider } from '../tools/CompactionDivider.tsx';
import { agentParts, compactionsOf } from '../../state/agent.ts';

type Loaded =
  | { readonly status: 'pending' }
  | { readonly status: 'error'; readonly error: ApiErrorBody }
  | { readonly status: 'ready'; readonly messages: readonly Message[] };

function TranscriptMessage({ message }: { readonly message: Message }) {
  const t = useCopy();
  const user = message.role === 'user';
  return (
    <MessageFrame
      variant={user ? 'user' : 'assistant'}
      author={user ? t('chatSurface.message.you') : t('chatSurface.message.agent')}
      headingLevel={3}
      time={message.createdAt}
    >
      <Stack gap="3">
        {user ? null : agentParts(message).map((part) => <AgentPartView key={part.id} part={part} />)}
        {message.content === '' ? null : <Text as="p">{message.content}</Text>}
      </Stack>
    </MessageFrame>
  );
}

export function SessionTranscript({
  sessionId,
  load,
  onClose,
}: {
  /** The session to show; null: the dialog is closed. */
  readonly sessionId: Id | null;
  readonly load: (sessionId: Id) => Promise<readonly Message[]>;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const [attempt, setAttempt] = useState(0);
  // Answers are kept with the request they answer, so a newer session or a retry reads as loading until its own lands.
  const [answer, setAnswer] = useState<{ readonly key: string; readonly value: Loaded } | null>(null);
  const key = `${sessionId ?? ''}#${String(attempt)}`;
  const loaded: Loaded = answer?.key === key ? answer.value : { status: 'pending' };

  useEffect(() => {
    if (sessionId === null) return undefined;
    let current = true;
    load(sessionId).then(
      (messages) => {
        if (current) setAnswer({ key, value: { status: 'ready', messages } });
      },
      (error: unknown) => {
        if (current) setAnswer({ key, value: { status: 'error', error: toApiErrorBody(error) } });
      },
    );
    return () => {
      current = false;
    };
  }, [sessionId, load, key]);

  return (
    <Dialog
      open={sessionId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('code.blame.transcript.title')}
      size="lg"
    >
      {loaded.status === 'pending' ? (
        <Skeleton lines={4} />
      ) : loaded.status === 'error' ? (
        <ErrorState
          title={t('code.blame.transcript.errorTitle')}
          error={loaded.error}
          onRetry={() => {
            setAttempt((n) => n + 1);
          }}
        />
      ) : loaded.messages.length === 0 ? (
        <EmptyState icon="history" title={t('code.blame.transcript.empty')} />
      ) : (
        <ScrollArea label={t('code.blame.transcript.label')} focusable>
          <Stack gap="4" as="ol">
            {loaded.messages.map((message) => (
              <li key={message.id}>
                <TranscriptMessage message={message} />
                {compactionsOf(message).map((part) => (
                  <CompactionDivider key={part.at} part={part} />
                ))}
              </li>
            ))}
          </Stack>
        </ScrollArea>
      )}
    </Dialog>
  );
}

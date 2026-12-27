/**
 * Messages sent while the agent works (steering, 2026-11-29). One look for each step of the way, built from the chat kit's own message row:
 *  - `SteerMessage`: the person's words, with a line saying where they are: waiting for the agent's next step (the
 *    page's own, above the composer), read between its steps (in the reply, where it landed), or back in the message box
 *    (the reply was stopped first). One that missed the reply's last step starts the next reply, whose own message it
 *    is: the reply draws nothing for it (`steerRenderers`, ./steer-renderer.ts).
 *  - `QueuedSteers`: this page's messages that wait for the running reply, oldest first, above the composer.
 */
import { MessageFrame } from '@cuckcode/chat-ui';
import { Stack, Text } from '@cuckcode/ui';
import type { SteerStatus } from '../../../../api/contract/index.ts';
import { t, useCopy } from '../../../../copy/index.ts';
import type { QueuedSteer } from '../../state/agent.ts';

type Where = SteerStatus | 'sending';

/** The line under the words: where the message is now. */
function lineOf(copy: ReturnType<typeof useCopy>, status: Where) {
  switch (status) {
    case 'sending':
      return copy('code.agent.steer.sending');
    case 'queued':
      return copy('code.agent.steer.queued');
    case 'delivered':
      return copy('code.agent.steer.delivered');
    case 'carried':
      return copy('code.agent.steer.carried');
    case 'returned':
      return copy('code.agent.steer.returned');
  }
}

export function SteerMessage({
  text,
  status,
  sentAt,
}: {
  readonly text: string;
  readonly status: Where;
  readonly sentAt: string;
}) {
  const copy = useCopy();
  return (
    <MessageFrame
      variant="user"
      author={copy('chatSurface.message.you')}
      headingLevel={3}
      density="compact"
      time={sentAt}
      footer={
        <Text tone="muted" size="sm">
          {lineOf(copy, status)}
        </Text>
      }
    >
      <Text as="p">{text}</Text>
    </MessageFrame>
  );
}

/** This page's messages waiting for the running reply's next step (nothing when none waits). */
export function QueuedSteers({ steers }: { readonly steers: readonly QueuedSteer[] }) {
  if (steers.length === 0) return null;
  return (
    <section aria-label={t('code.agent.steer.waiting')}>
      <Stack gap="2">
        {steers.map((steer) => (
          <SteerMessage key={steer.id} text={steer.text} status={steer.status} sentAt={steer.sentAt} />
        ))}
      </Stack>
    </section>
  );
}

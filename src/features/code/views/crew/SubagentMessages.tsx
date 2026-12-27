/**
 * An opened subagent's transcript in the Code tab (A2.7): its own session's messages (`listCodeSessionMessages` on
 * its id — a subagent's session is a session of the same person), read once when opened and again as its card
 * changes status. Text only: its tool calls are its own session's parts, shown in its transcript's turns.
 */
import { useEffect, useState } from 'react';
import { MessageFrame } from '@cuckcode/chat-ui';
import { Skeleton, Stack, Text } from '@cuckcode/ui';
import type { ApiClient } from '../../../../api/index.ts';
import type { Message } from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';

type Loaded =
  | { readonly key: string; readonly status: 'ready'; readonly messages: readonly Message[] }
  | { readonly key: string; readonly status: 'error' };

export function SubagentMessages({
  api,
  subagentId,
  version,
}: {
  readonly api: ApiClient;
  readonly subagentId: string;
  /** Changes when its card's status changes, so a finished subagent's last words show. */
  readonly version: string;
}) {
  const t = useCopy();
  const key = `${subagentId}:${version}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    api.listCodeSessionMessages(subagentId, { limit: 100 }, { signal: controller.signal }).then(
      (page) => {
        setLoaded({ key, status: 'ready', messages: page.data });
      },
      () => {
        if (!controller.signal.aborted) setLoaded({ key, status: 'error' });
      },
    );
    return () => {
      controller.abort();
    };
  }, [api, subagentId, key]);

  // While a newer read runs, the last one stays on screen (no flash back to the skeleton).
  if (loaded === null)
    return (
      <div role="status" aria-busy="true" aria-label={t('code.crew.transcript.loading')}>
        <Skeleton lines={3} />
      </div>
    );
  if (loaded.status === 'error')
    return (
      <Text as="p" tone="muted">
        {t('code.crew.transcript.failed')}
      </Text>
    );
  if (loaded.messages.length === 0)
    return (
      <Text as="p" tone="muted">
        {t('code.crew.transcript.empty')}
      </Text>
    );
  return (
    <div data-ui="subagent-messages">
      <Stack gap="3">
        {loaded.messages.map((message) => (
          <MessageFrame
            key={message.id}
            variant={message.role === 'user' ? 'user' : 'assistant'}
            author={message.role === 'user' ? t('code.crew.transcript.you') : t('code.crew.transcript.agent')}
            headingLevel={3}
            time={message.createdAt}
          >
            <Text as="p">{message.content}</Text>
          </MessageFrame>
        ))}
      </Stack>
    </div>
  );
}

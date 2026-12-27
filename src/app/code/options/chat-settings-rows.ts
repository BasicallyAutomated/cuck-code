/**
 * A chat on sessions' own settings in its options menu (one chat, step 15; the Chat tab's "Use memory" and "Knowledge
 * bases" rows, `chat.contextTools`): the session's memory switch and the knowledge bases it reads (`CodeSession.useMemory`,
 * `knowledgeBaseIds`, lane S 14b), changed through `updateCodeSession`. The knowledge bases a chat may use are the ones a
 * new chat is offered (`getNewConversationContext`). In the app layer: every chat's (the Code tab's open chat through
 * src/features/code/views/chats/use-chat-settings.ts, New chat directly). They apply from the chat's next message. A temporary chat has no
 * memory. New chat (src/features/chat/NewChatView.tsx) offers the same rows over the choices it holds until the chat
 * starts (2026-12-11: one chat): the rows read and save through a `ChatSettingsSource`.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { UpdateCodeSessionRequest } from '../../../api/contract/index.ts';
import type { ApiClient } from '../../../api/index.ts';
import { toApiErrorBody } from '../../shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import type { ComposerMenuItem, ComposerMenuSwitch } from '@cuckcode/chat-ui';

/** What the rows read and where a change goes: an open chat's session, or New chat's held choices. */
export interface ChatSettingsSource {
  readonly temporary: boolean;
  /** Absent: on (the default). */
  readonly useMemory?: boolean;
  readonly knowledgeBaseIds?: readonly string[];
  readonly save: (patch: Pick<UpdateCodeSessionRequest, 'useMemory' | 'knowledgeBaseIds'>) => Promise<unknown>;
}

export function useChatSettingsRows(
  api: Pick<ApiClient, 'getNewConversationContext'>,
  source: ChatSettingsSource | null,
): readonly ComposerMenuItem[] {
  const t = useCopy();
  const toast = useToast();
  const [opened, setOpened] = useState(false);
  const on = CAPABILITIES.chat.contextTools && source !== null;
  const temporary = source?.temporary === true;
  const offered = useQuery({
    queryKey: ['code', 'chat-settings', 'offered', temporary] as const,
    queryFn: ({ signal }) => api.getNewConversationContext(temporary ? { temporary: true } : {}, { signal }),
    enabled: on,
    staleTime: 60_000,
  });
  if (!CAPABILITIES.chat.contextTools || source === null) return [];
  const save = (patch: Parameters<ChatSettingsSource['save']>[0]): void => {
    source.save(patch).catch((error: unknown) => {
      toast.show({
        title: t('chat.sidebar.announce.failed', { reason: t(`errors.code.${toApiErrorBody(error).code}`) }),
        tone: 'danger',
      });
    });
  };
  const chosen = new Set(source.knowledgeBaseIds ?? []);
  const memoryAvailable = offered.data?.memoryAvailable ?? true;
  const memory: ComposerMenuSwitch = {
    kind: 'switch',
    id: 'use-memory',
    label: t('chat.agent.tools.useMemory'),
    checked: !temporary && source.useMemory !== false,
    onChange: (checked) => {
      save({ useMemory: checked });
    },
    ...(temporary || !memoryAvailable ? { disabledReason: t('chat.agent.tools.memoryOff') } : {}),
  };
  const bases = offered.data?.knowledgeBases ?? [];
  const status = offered.isError ? 'error' : offered.data === undefined && opened ? 'loading' : undefined;
  const count = bases.filter((base) => chosen.has(base.id)).length;
  return [
    memory,
    {
      kind: 'group',
      id: 'knowledge',
      label: t('chat.agent.tools.knowledgeGroup'),
      items: bases.map((base): ComposerMenuSwitch => ({
        kind: 'switch',
        id: base.id,
        // A knowledge base's name is the person's own words.
        label: base.name,
        checked: chosen.has(base.id),
        onChange: (checked) => {
          const next = new Set(chosen);
          if (checked) next.add(base.id);
          else next.delete(base.id);
          save({ knowledgeBaseIds: [...next] });
        },
        ...(base.available ? {} : { disabledReason: t('chat.agent.tools.unavailable') }),
      })),
      empty: t('chat.agent.tools.noKnowledge'),
      onOpen: () => {
        setOpened(true);
      },
      onRetry: () => void offered.refetch(),
      ...(status === undefined ? {} : { status }),
      ...(count === 0 ? {} : { summary: t('chat.agent.tools.onCount', { count }) }),
    },
  ];
}

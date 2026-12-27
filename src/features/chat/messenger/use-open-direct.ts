/**
 * `/chat?to=<personId>` (the People tab's "Message"): opens the direct conversation with that person, starting it when
 * there is none (`createConversation` with `kind: 'direct'` answers the existing one), then replaces the URL with the
 * conversation's, so Back never returns to the half-way page. A failure says why and leaves the param behind.
 * Messenger mode only: with it off the param is ignored (chat opens as usual).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { CHAT_TO_PARAM, paths } from '../../../app/route-paths.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { chatKeys } from '../state/queries.ts';
import type { ChatRuntime } from '../state/runtime.ts';
import { messengerKeys } from './queries.ts';
import { useUpdateSearchParams } from '../../../app/url-search.ts';

/** True while the conversation is being opened. */
export function useOpenDirect(runtime: ChatRuntime): boolean {
  const t = useCopy();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const setParams = useUpdateSearchParams();
  const personId = CAPABILITIES.messaging.enabled ? params.get(CHAT_TO_PARAM) : null;
  const [opening, setOpening] = useState<string | null>(null);
  const started = useRef<string | null>(null);

  useEffect(() => {
    if (personId === null || personId === '' || started.current === personId) return;
    started.current = personId;
    setOpening(personId);
    const { api } = runtime.services;
    api.createConversation({ kind: 'direct', participantIds: [personId] }).then(
      (conversation) => {
        queryClient.setQueryData(chatKeys.conversation(conversation.id), conversation);
        void queryClient.invalidateQueries({ queryKey: messengerKeys.conversations() });
        setOpening(null);
        void navigate(paths.conversation(conversation.id), { replace: true, state: { focus: 'composer' } });
      },
      (error: unknown) => {
        setOpening(null);
        toast.show({
          title: t('chat.messenger.openFailed', { reason: t(`errors.code.${toApiErrorBody(error).code}`) }),
          tone: 'warning',
        });
        setParams(
          (current) => {
            const next = new URLSearchParams(current);
            next.delete(CHAT_TO_PARAM);
            return next;
          },
          { replace: true },
        );
      },
    );
  }, [personId, runtime, queryClient, navigate, toast, t, setParams]);

  return opening !== null;
}

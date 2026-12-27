/**
 * The assistant of an open chat on sessions (`chat.assistantPicker`; one chat: the Chat tab's assistant picker, which
 * chose one at New chat only, now on the open chat): the header's picker shows the session's custom assistant
 * (`CodeSession.assistantId`; one deleted meanwhile reads as the default) and a pick goes to the session
 * (`updateCodeSession { assistantId }`, null for the default), applying from the chat's next message. Shown once the
 * assistants loaded and there is at least one, as on New chat. Off: no picker, no request.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CAPABILITIES } from '../../../../../config/capabilities.ts';
import type { CodeSession } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useToast, type ModelOption } from '@cuckcode/ui';
import { ModelPicker } from '@cuckcode/chat-ui';

/** The picker's value for "no custom assistant". */
const DEFAULT_ASSISTANT = 'default';

/** The query key of the session the chat page reads (./ChatPage.tsx). */
const chatKey = (sessionId: string) => ['code', 'chat', sessionId] as const;

function AssistantPicker({ session }: { readonly session: CodeSession }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const { data } = useQuery({
    queryKey: ['code', 'chat', 'assistants'] as const,
    queryFn: ({ signal }) => api.listAssistants({ signal }),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const change = useMutation({
    mutationFn: (assistantId: string | null) => api.updateCodeSession(session.id, { assistantId }),
    onSuccess: (updated) => {
      client.setQueryData(chatKey(session.id), updated);
    },
    onError: (error) => {
      toast.show({
        title: t('chat.sidebar.announce.failed', { reason: t(`errors.code.${toApiErrorBody(error).code}`) }),
        tone: 'danger',
      });
    },
  });
  const assistants = data?.assistants ?? [];
  if (assistants.length === 0) return null;
  const options: ModelOption[] = [
    {
      id: DEFAULT_ASSISTANT,
      name: t('chat.agent.assistant.default'),
      description: t('chat.agent.assistant.defaultDescription'),
    },
    // An assistant's name and description are the person's own words.
    ...assistants.map((assistant) => ({ id: assistant.id, name: assistant.name, description: assistant.description })),
  ];
  const saved = change.isPending ? (change.variables ?? DEFAULT_ASSISTANT) : (session.assistantId ?? DEFAULT_ASSISTANT);
  const value = assistants.some((assistant) => assistant.id === saved) ? saved : DEFAULT_ASSISTANT;
  return (
    <ModelPicker
      label={t('chat.agent.assistant.label')}
      value={value}
      models={options}
      onChange={(next) => {
        if (next !== value) change.mutate(next === DEFAULT_ASSISTANT ? null : next);
      }}
      placement="header"
    />
  );
}

const NoPicker = (_props: { readonly session: CodeSession }) => null;

/** The header's assistant picker for a projectless chat (none for a project's session, or with the switch off). */
export const ChatAssistantMenu = CAPABILITIES.chat.assistantPicker ? AssistantPicker : NoPicker;

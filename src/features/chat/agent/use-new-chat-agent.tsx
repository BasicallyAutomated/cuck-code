/**
 * What the agent controls add to the new-chat page (/chat), each behind its switch (config/capabilities.ts › chat):
 *  - `temporary`: a "Temporary chat" toggle in the header (IconButton `pressed`) and, while it is on, a banner that
 *    says what it means; the first send creates the conversation with `temporary: true`.
 *  - `assistantPicker`: a picker of the custom assistants (`listAssistants`; shown only once they loaded and there is
 *    at least one) in the header; the choice goes with the create as `assistantId`.
 * The switch picks each hook (an inert one when off), so a build with a switch off drops its code and its request.
 */
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { CreateConversationRequest } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { useCopy } from '../../../copy/index.ts';
import { IconButton, type ModelOption } from '@cuckcode/ui';
import { ModelPicker } from '@cuckcode/chat-ui';
import { assistantsQueryOptions } from './queries.ts';
import { TemporaryBanner } from './TemporaryBanner.tsx';

/** The picker's value for "no custom assistant". */
export const DEFAULT_ASSISTANT = 'default';

interface AgentPart {
  /** Fields for `createConversation`. */
  readonly request: CreateConversationRequest;
  /** A header action, or null. */
  readonly action: ReactNode;
  /** A banner under the header, or null. */
  readonly banner: ReactNode;
}

const NONE: AgentPart = { request: {}, action: null, banner: null };

function useTemporaryToggle(): AgentPart {
  const t = useCopy();
  const [temporary, setTemporary] = useState(false);
  return useMemo(
    () => ({
      request: temporary ? { temporary: true } : {},
      action: (
        <IconButton
          icon="temporary"
          label={t('chat.agent.temporary.toggle')}
          pressed={temporary}
          onClick={() => {
            setTemporary((on) => !on);
          }}
        />
      ),
      banner: temporary ? <TemporaryBanner starting /> : null,
    }),
    [temporary, t],
  );
}

function useAssistantChoice(): AgentPart {
  const t = useCopy();
  const { api } = useServices();
  const { data } = useQuery(assistantsQueryOptions(api));
  const [chosen, setChosen] = useState(DEFAULT_ASSISTANT);
  return useMemo(() => {
    const assistants = data?.assistants ?? [];
    if (assistants.length === 0) return NONE;
    const options: ModelOption[] = [
      {
        id: DEFAULT_ASSISTANT,
        name: t('chat.agent.assistant.default'),
        description: t('chat.agent.assistant.defaultDescription'),
      },
      ...assistants.map((assistant) => ({
        id: assistant.id,
        name: assistant.name,
        description: assistant.description,
      })),
    ];
    // An assistant deleted meanwhile falls back to the default.
    const value = assistants.some((assistant) => assistant.id === chosen) ? chosen : DEFAULT_ASSISTANT;
    return {
      request: value === DEFAULT_ASSISTANT ? {} : { assistantId: value },
      action: (
        <ModelPicker
          label={t('chat.agent.assistant.label')}
          value={value}
          models={options}
          onChange={setChosen}
          placement="header"
        />
      ),
      banner: null,
    };
  }, [data, chosen, t]);
}

const useNoAgentPart = (): AgentPart => NONE;
const useTemporary = CAPABILITIES.chat.temporary ? useTemporaryToggle : useNoAgentPart;
const useAssistant = CAPABILITIES.chat.assistantPicker ? useAssistantChoice : useNoAgentPart;

export interface NewChatAgent {
  readonly request: CreateConversationRequest;
  /** Header actions (the picker, then the toggle), or undefined when there are none. */
  readonly actions: ReactNode | undefined;
  readonly banner: ReactNode;
}

export function useNewChatAgent(): NewChatAgent {
  const temporary = useTemporary();
  const assistant = useAssistant();
  return useMemo(() => {
    const actions =
      temporary.action === null && assistant.action === null ? undefined : (
        <>
          {assistant.action}
          {temporary.action}
        </>
      );
    return { request: { ...assistant.request, ...temporary.request }, actions, banner: temporary.banner };
  }, [temporary, assistant]);
}

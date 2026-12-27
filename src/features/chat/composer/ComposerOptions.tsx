/**
 * The composer's one options menu in the chat (A2.40, UI-SPEC § 6.2): the chat kit's ComposerMenu built from what this
 * conversation offers, in the spec's fixed order — what answers (the model), what it may reach (memory, connectors,
 * knowledge bases), how you talk (voice). Each row is there only when its switch is on (config/capabilities.ts ›
 * chat, media):
 *  - `modelPicker`: the Model row (a sub-view of the models); its short name labels the trigger;
 *  - `usage`: the context meter in the menu's header, from the conversation record's `usage` (refetched after
 *    every reply);
 *  - `contextTools`: Use memory, Connectors and Knowledge bases for this conversation. The context is fetched the
 *    first time the menu opens (`getConversationContext`); a switch applies at once (`updateConversationContext`),
 *    optimistically: the change shows at once and is put back, with a toast, if the server refuses. A new chat
 *    (/chat, `held`) offers them too, over what it would start with (`getNewConversationContext`): its switches
 *    change the held choices, which the new-chat view applies once the conversation exists, before the first
 *    message is sent (they were missing until the first reply, overnight 2026-11-19);
 *  - voice mode (`onVoiceMode`, gated by the caller): Voice conversation, the last row.
 * The trigger's dot shows while the model differs from the server's default (the person picked another).
 * Its own memo boundary with its own subscriptions: a record refresh or a context change re-renders this, never the
 * composer.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { memo, useState, type RefObject } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type {
  ConversationContext,
  ConversationContextPatch,
  NewConversationContext,
} from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { formatCount, pluralForm, toApiErrorBody } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { TourAnchor, useComposerOptionsControl, useToast, type ModelOption } from '@cuckcode/ui';
import { ComposerMenu, type ComposerMenuItem, type ComposerMenuSwitch } from '@cuckcode/chat-ui';
import { conversationQueryOptions } from '../state/queries.ts';
import { contextPatch, TOOL_GROUPS } from '../agent/context-patch.ts';
import { agentKeys, CONTEXT_MUTATION_KEY, contextQueryOptions, newContextQueryOptions } from '../agent/queries.ts';

/** The model picker's state (`CAPABILITIES.chat.modelPicker`); omit while the models are not loaded. */
export interface ComposerModel {
  readonly value: string;
  readonly models: readonly ModelOption[];
  readonly onChange: (modelId: string) => void;
}

/**
 * A new chat's choices before its conversation exists (/chat): the patch it will apply, and whether it will be
 * temporary (memory cannot be on then).
 */
export interface HeldContext {
  readonly patch: ConversationContextPatch;
  readonly onChange: (patch: ConversationContextPatch) => void;
  readonly temporary: boolean;
}

/** `context` with the patch applied (what the switches show until the server answers). */
function applyPatch<C extends NewConversationContext>(context: C, patch: ConversationContextPatch): C {
  const mark = (sources: ConversationContext['connectors'], ids: readonly string[] | undefined) =>
    ids === undefined ? sources : sources.map((source) => ({ ...source, enabled: ids.includes(source.id) }));
  return {
    ...context,
    ...(patch.useMemory === undefined ? {} : { useMemory: patch.useMemory }),
    connectors: mark(context.connectors, patch.connectorIds),
    knowledgeBases: mark(context.knowledgeBases, patch.knowledgeBaseIds),
    ...(context.agent === undefined || patch.permissionMode === undefined
      ? {}
      : { agent: { ...context.agent, permissionMode: patch.permissionMode } }),
  };
}

function useUpdateContext(conversationId: string) {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const toast = useToast();
  const t = useCopy();
  const key = agentKeys.context(conversationId);
  return useMutation({
    mutationKey: CONTEXT_MUTATION_KEY,
    // One change at a time per conversation, in order (each PATCH sends a whole list).
    scope: { id: `chat-context-${conversationId}` },
    mutationFn: (patch: ConversationContextPatch) => api.updateConversationContext(conversationId, patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<ConversationContext>(key);
      if (previous !== undefined) queryClient.setQueryData(key, applyPatch(previous, patch));
      return { previous };
    },
    onError: (error, _patch, context) => {
      if (context?.previous !== undefined) queryClient.setQueryData(key, context.previous);
      toast.show({
        title: t('chat.agent.tools.saveFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
    onSuccess: (answer) => {
      queryClient.setQueryData(key, answer);
    },
  });
}

/** The conversation's usage for the menu's header (`chat.usage`); null while the record has none. */
function useUsage(conversationId: string | undefined) {
  const { api } = useServices();
  const { data } = useQuery({
    ...conversationQueryOptions(api, conversationId ?? ''),
    enabled: CAPABILITIES.chat.usage && conversationId !== undefined,
    select: (record) => record.usage,
  });
  return data === undefined ? null : { usedTokens: data.contextTokens, contextWindow: data.contextWindow };
}

/**
 * The tool rows (`chat.contextTools`): memory, connectors, knowledge bases; fetched once the menu has opened. With no
 * conversation, the held choices (`held`) over what a new chat would start with.
 */
function useToolRows(
  conversationId: string | undefined,
  opened: boolean,
  held: HeldContext | undefined,
): readonly ComposerMenuItem[] {
  const t = useCopy();
  const { api } = useServices();
  const existing = conversationId !== undefined;
  const active = CAPABILITIES.chat.contextTools && (existing || held !== undefined);
  const context = useQuery({
    ...contextQueryOptions(api, conversationId ?? ''),
    enabled: active && opened && existing,
  });
  const fresh = useQuery({
    ...newContextQueryOptions(api, held?.temporary ?? false),
    enabled: active && opened && !existing,
  });
  const update = useUpdateContext(conversationId ?? '');
  if (!active) return [];
  const source = existing ? context : fresh;
  const data: NewConversationContext | undefined = existing
    ? context.data
    : fresh.data === undefined
      ? undefined
      : applyPatch(fresh.data, held?.patch ?? {});
  const status = data !== undefined ? undefined : source.error === null ? ('loading' as const) : ('error' as const);
  const retry = (): void => {
    void source.refetch();
  };
  const toggle = (groupId: string, itemId: string, checked: boolean): void => {
    if (data === undefined) return;
    const patch = contextPatch(data, groupId, itemId, checked);
    if (patch === null) return;
    if (existing) update.mutate(patch);
    else held?.onChange({ ...held.patch, ...patch });
  };
  const sourceSwitches = (groupId: string, sources: ConversationContext['connectors']): ComposerMenuSwitch[] =>
    sources.map((source) => ({
      kind: 'switch',
      id: source.id,
      label: source.name,
      checked: source.enabled,
      onChange: (checked) => {
        toggle(groupId, source.id, checked);
      },
      ...(source.available ? {} : { disabledReason: t('chat.agent.tools.unavailable') }),
    }));
  const onCount = (sources: ConversationContext['connectors']): string | undefined => {
    const on = sources.filter((source) => source.enabled).length;
    return on === 0 ? undefined : t('chat.agent.tools.onCount', { count: on });
  };
  const memory: ComposerMenuSwitch = {
    kind: 'switch',
    id: 'use-memory',
    label: t('chat.agent.tools.useMemory'),
    checked: data?.useMemory ?? false,
    onChange: (checked) => {
      toggle(TOOL_GROUPS.memory, 'use-memory', checked);
    },
    ...(data === undefined
      ? { disabledReason: status === 'error' ? t('chat.agent.tools.unavailable') : t('chat.agent.tools.loading') }
      : data.memoryAvailable
        ? {}
        : { disabledReason: t('chat.agent.tools.memoryOff') }),
  };
  const agent = data?.agent;
  // The chat's agent (the same as a Code session's): its approval mode, and every tool it may call, listed as they
  // are (each always on: the mode decides which ask first).
  const agentRows: ComposerMenuItem[] =
    agent === undefined
      ? []
      : [
          {
            kind: 'choice',
            id: 'approval-mode',
            label: t('chat.agent.tools.approvals'),
            value: agent.permissionMode,
            options: agent.modes.map((mode) => ({
              value: mode,
              label: t(`chat.agent.tools.modes.${mode}`),
              description: t(`chat.agent.tools.modeDescriptions.${mode}`),
            })),
            onChange: (value) => {
              const permissionMode = agent.modes.find((mode) => mode === value);
              if (permissionMode === undefined) return;
              if (existing) update.mutate({ permissionMode });
              else held?.onChange({ ...held.patch, permissionMode });
            },
          },
          {
            kind: 'group',
            id: TOOL_GROUPS.agentTools,
            label: t('chat.agent.tools.agentGroup'),
            summary:
              pluralForm(agent.tools.length) === 'one'
                ? t('chat.agent.tools.agentCount.one', { count: formatCount(agent.tools.length) })
                : t('chat.agent.tools.agentCount.other', { count: formatCount(agent.tools.length) }),
            items: agent.tools.map((tool) => ({
              kind: 'switch',
              id: tool.name,
              label: tool.name,
              description: tool.description,
              checked: true,
              onChange: () => undefined,
              disabledReason: t('chat.agent.tools.agentToolNote'),
            })),
            empty: t('chat.agent.tools.noAgentTools'),
          },
        ];
  return [
    ...agentRows,
    memory,
    {
      kind: 'group',
      id: TOOL_GROUPS.connectors,
      label: t('chat.agent.tools.connectorsGroup'),
      items: data === undefined ? [] : sourceSwitches(TOOL_GROUPS.connectors, data.connectors),
      empty: t('chat.agent.tools.noConnectors'),
      onRetry: retry,
      ...(status === undefined ? {} : { status }),
      ...(data === undefined ? {} : withSummary(onCount(data.connectors))),
    },
    {
      kind: 'group',
      id: TOOL_GROUPS.knowledge,
      label: t('chat.agent.tools.knowledgeGroup'),
      items: data === undefined ? [] : sourceSwitches(TOOL_GROUPS.knowledge, data.knowledgeBases),
      empty: t('chat.agent.tools.noKnowledge'),
      onRetry: retry,
      ...(status === undefined ? {} : { status }),
      ...(data === undefined ? {} : withSummary(onCount(data.knowledgeBases))),
    },
  ];
}

const withSummary = (summary: string | undefined): { summary?: string } => (summary === undefined ? {} : { summary });

export interface ComposerOptionsProps {
  /** The conversation (absent on /chat: the tool rows then show `held`, when given). */
  readonly conversationId?: string;
  readonly model?: ComposerModel;
  /** The model is the server's default (no dot for it). */
  readonly modelIsDefault?: boolean;
  readonly onVoiceMode?: () => void;
  /** Absent: the composer around it opens it (ChatComposer: Ctrl/⌘ + . and Ctrl/⌘ + Shift + M). */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly view?: string | null;
  readonly onViewChange?: (view: string | null) => void;
  readonly triggerRef?: RefObject<HTMLButtonElement | null>;
  /** A new chat (no `conversationId`): its held context choices, applied once it is created. */
  readonly held?: HeldContext;
}

/** Memoized: the composer re-renders on typing, this does not. */
export const ComposerOptions = memo(function ComposerOptions({
  conversationId,
  model,
  modelIsDefault = true,
  onVoiceMode,
  open,
  onOpenChange,
  view,
  onViewChange,
  triggerRef,
  held,
}: ComposerOptionsProps) {
  const t = useCopy();
  const control = useComposerOptionsControl();
  const isOpen = open ?? control?.open ?? false;
  const setOpen = onOpenChange ?? control?.onOpenChange;
  const [opened, setOpened] = useState(false);
  // Opened by the composer's keys too: the tool rows load once it has been open.
  if (isOpen && !opened) setOpened(true);
  const usage = useUsage(conversationId);
  const tools = useToolRows(conversationId, opened, held);
  const models = CAPABILITIES.chat.modelPicker && model !== undefined && model.models.length > 0 ? model : undefined;
  const current = models?.models.find((candidate) => candidate.id === models.value);

  const answers: ComposerMenuItem[] =
    models === undefined
      ? []
      : [
          {
            kind: 'choice',
            id: 'model',
            label: t('chat.composer.model'),
            value: models.value,
            options: models.models.map((option) => ({
              value: option.id,
              label: option.name,
              ...(option.description === undefined ? {} : { description: option.description }),
              ...(option.disabledReason === undefined ? {} : { disabledReason: option.disabledReason }),
            })),
            onChange: models.onChange,
          },
        ];
  const voice: ComposerMenuItem[] =
    onVoiceMode === undefined
      ? []
      : [{ kind: 'action', id: 'voice', label: t('chat.voice.title'), icon: 'voiceMode', onSelect: onVoiceMode }];
  if (answers.length === 0 && tools.length === 0 && voice.length === 0) return null;

  return (
    <TourAnchor id="chat.model">
      <ComposerMenu
        sections={[answers, tools, voice]}
        {...(current === undefined ? {} : { modelName: current.name })}
        changed={!modelIsDefault}
        context={CAPABILITIES.chat.usage ? usage : null}
        open={isOpen}
        onOpenChange={(next) => {
          if (next) setOpened(true);
          setOpen?.(next);
        }}
        view={view ?? control?.view ?? null}
        onViewChange={(next) => {
          (onViewChange ?? control?.onViewChange)?.(next);
        }}
        {...(triggerRef === undefined ? {} : { triggerRef })}
      />
    </TourAnchor>
  );
});

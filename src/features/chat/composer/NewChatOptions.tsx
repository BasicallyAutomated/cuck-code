/**
 * New chat's options menu: the one chat's (2026-12-11), the same AgentOptions as every open chat (src/app/code/options/AgentOptions.tsx):
 * the model (Auto first), the effort, the mode, the chat's memory and knowledge bases, and voice mode last. Before the
 * chat exists they are held here and go with its start (../NewChatView.tsx): the model in the Chat tab's store (as the
 * picker before it), the rest in `NewChatHeld`. No context meter yet (nothing has been said) and no routing switch (it
 * is the session's, on its Auto default). With another harness held, no Model row: it runs its own model.
 */
import { useStore } from 'zustand';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { AUTO_MODEL_ID } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { useCopy } from '../../../copy/index.ts';
import { TourAnchor } from '@cuckcode/ui';
import type { ComposerMenuItem } from '@cuckcode/chat-ui';
import { AgentOptions } from '../../../app/code/options/AgentOptions.tsx';
import { useChatSettingsRows, type ChatSettingsSource } from '../../../app/code/options/chat-settings-rows.ts';
import { SESSION_MODES } from '../../../app/code/options/session-modes.ts';
import type { ChatUiStore } from '../state/ui-store.ts';
import type { NewChatHeld } from './new-chat-held.ts';

export interface NewChatOptionsProps {
  readonly store: ChatUiStore;
  readonly held: NewChatHeld;
  readonly onHeld: (next: NewChatHeld) => void;
  /** The chat will be temporary: no memory. */
  readonly temporary: boolean;
  /** Another harness is held: it runs its own model (no Model row). */
  readonly harnessOwnsModel: boolean;
  readonly onVoiceMode?: () => void;
}

export function NewChatOptions({ store, held, onHeld, temporary, harnessOwnsModel, onVoiceMode }: NewChatOptionsProps) {
  const t = useCopy();
  const { api } = useServices();
  const modelId = useStore(store, (state) => state.modelId);
  const setModel = useStore(store, (state) => state.setModel);
  const { patch } = held;
  const source: ChatSettingsSource = {
    temporary,
    ...(patch.useMemory === undefined ? {} : { useMemory: patch.useMemory }),
    ...(patch.knowledgeBaseIds === undefined ? {} : { knowledgeBaseIds: patch.knowledgeBaseIds }),
    save: (change) => {
      onHeld({ ...held, patch: { ...patch, ...change } });
      return Promise.resolve();
    },
  };
  const settings = useChatSettingsRows(api, source);
  const voice: ComposerMenuItem[] =
    onVoiceMode === undefined
      ? []
      : [{ kind: 'action', id: 'voice', label: t('chat.voice.title'), icon: 'voiceMode', onSelect: onVoiceMode }];
  const picks = CAPABILITIES.chat.modelPicker && !harnessOwnsModel;
  return (
    <TourAnchor id="chat.model">
      <AgentOptions
        api={api}
        choice={{ modelId: picks ? modelId : null, effort: held.effort }}
        onChoice={(change) => {
          // Auto (the routing ladder's pick) is the start's default: no model named.
          if (change.modelId !== undefined) setModel(change.modelId === AUTO_MODEL_ID ? null : change.modelId);
          if (change.effort !== undefined) onHeld({ ...held, effort: change.effort });
        }}
        mode={patch.permissionMode ?? 'ask'}
        modes={SESSION_MODES}
        onModeChange={(permissionMode) => {
          onHeld({ ...held, patch: { ...patch, permissionMode } });
        }}
        running={false}
        extra={[...settings, ...voice]}
        noModel={!picks}
      />
    </TourAnchor>
  );
}

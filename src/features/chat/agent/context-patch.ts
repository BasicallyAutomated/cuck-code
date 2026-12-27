/** The tools menu's switches → a `ConversationContextPatch` (chat.contextTools; ../composer/ComposerOptions.tsx). */
import type { ConversationContextPatch, NewConversationContext } from '../../../api/contract/index.ts';

/** The tools menu's groups (ToggleGroupList ids). */
export const TOOL_GROUPS = {
  memory: 'memory',
  connectors: 'connectors',
  knowledge: 'knowledge',
  agentTools: 'agent-tools',
} as const;

/** The patch one switch makes to `context`. */
export function contextPatch(
  context: NewConversationContext,
  groupId: string,
  itemId: string,
  checked: boolean,
): ConversationContextPatch | null {
  const toggled = (sources: NewConversationContext['connectors']): string[] =>
    sources.filter((source) => (source.id === itemId ? checked : source.enabled)).map((source) => source.id);
  if (groupId === TOOL_GROUPS.memory) return { useMemory: checked };
  if (groupId === TOOL_GROUPS.connectors) return { connectorIds: toggled(context.connectors) };
  if (groupId === TOOL_GROUPS.knowledge) return { knowledgeBaseIds: toggled(context.knowledgeBases) };
  return null;
}

/**
 * An open chat's settings rows (the one options menu's memory and knowledge bases: ../../../../app/code/options/
 * chat-settings-rows.ts) over its session, saved through its agent.
 */
import type { CodeSession } from '../../../../api/contract/index.ts';
import type { ChatSettingsSource } from '../../../../app/code/options/chat-settings-rows.ts';
import type { AgentController } from '../../state/agent.ts';

export { useChatSettingsRows } from '../../../../app/code/options/chat-settings-rows.ts';

/** An open chat's source: its session, saved through its agent (none for a project's session). */
export function sessionSettingsSource(
  agent: Pick<AgentController, 'setChatSettings'>,
  session: CodeSession | null,
): ChatSettingsSource | null {
  if (session?.projectless !== true) return null;
  return {
    temporary: session.temporary === true,
    ...(session.useMemory === undefined ? {} : { useMemory: session.useMemory }),
    ...(session.knowledgeBaseIds === undefined ? {} : { knowledgeBaseIds: session.knowledgeBaseIds }),
    save: (patch) => agent.setChatSettings(patch),
  };
}

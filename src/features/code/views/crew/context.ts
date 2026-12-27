/**
 * Where the Code tab's crew comes from: whoever runs the session's agent provides it (the sessions lane's transport
 * on a server-hosted session, the local engine in local mode, a scripted crew in the walks). Absent: the session
 * runs no subagents, and the crew bar draws nothing.
 */
import { createContext, useContext } from 'react';
import type { CrewSnapshot } from '@cuckcode/chat-ui';
import type { AgentPartAction } from '../../../../api/contract/index.ts';

export interface CodeCrewValue {
  readonly snapshot: CrewSnapshot | null;
  readonly act: (action: Extract<AgentPartAction, { kind: 'subagent' }>) => void;
  /** Opens a subagent's transcript (beside the parent's, or a full sheet on a phone). */
  readonly open: (subagentId: string) => void;
  readonly busyIds?: ReadonlySet<string>;
}

export const CodeCrewContext = createContext<CodeCrewValue | null>(null);

export function useCodeCrew(): CodeCrewValue | null {
  return useContext(CodeCrewContext);
}

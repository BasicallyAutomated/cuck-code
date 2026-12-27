/**
 * The open session's pin toggle (./PinSessionAction.tsx) wired to its agent controller: pressing it pins or unpins
 * the session on the server, then the lists that order by pins read again (./use-pin-refresh.ts). Nothing while no
 * session is open or once it is closed (closing unpins it).
 */
import type { AgentController } from '../../state/agent.ts';
import { useAgentState } from '../../state/workspace.ts';
import { isPinned } from './pin-order.ts';
import { PinSessionAction } from './PinSessionAction.tsx';
import { usePinRefresh } from './use-pin-refresh.ts';

export function OpenSessionPin({ agent }: { readonly agent: AgentController }) {
  const state = useAgentState(agent);
  const refreshPins = usePinRefresh();
  const session = state.session;
  if (session === null || session.status === 'closed') return null;
  return (
    <PinSessionAction
      pinned={isPinned(session)}
      disabled={state.status !== 'ready'}
      onToggle={(next) => {
        void agent.setPinned(next).then(() => {
          refreshPins(session.projectId);
        });
      }}
    />
  );
}

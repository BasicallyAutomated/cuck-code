/**
 * A chat's permission mode is its own (backlog permission-mode-leaks-between-chats, 2026-12-08: a chat the person never
 * put in Plan was in Plan after they switched to it from a chat that was). One controller (./agent.ts) serves every
 * chat of a project's workspace, and one host-permissions mode its local host. Its async steps used to land on
 * whichever chat was open when they answered:
 *
 *  - a mode change the server answered after the person switched chats put the chat they left (its id, its mode)
 *    back in place of the one they opened, and set the host to that mode;
 *  - two chats opened one after the other: the one whose history answered last was shown, not the one asked for last;
 *  - the local host offers neither Auto nor Bypass and ignored them, so a chat in Auto opened after one in Plan left
 *    the host in Plan.
 *
 * So switches and mode changes run one at a time, in the order asked (a switch asked for before an earlier one started
 * is the only one made, and one still loading is given up for it: a slow chat never holds up the next click), and after
 * each the host takes the open chat's own mode.
 */
import type { PermissionMode } from '../../../api/contract/index.ts';
import { createAgentController, type AgentController, type AgentControllerOptions } from './agent.ts';

/**
 * The mode the local host takes for a chat in `mode`. It offers neither Auto nor Bypass (and ignores them:
 * src/app/code/local/local-workspace.ts), so those ask, as a fresh host does, instead of leaving the host in the mode of
 * the chat open before (Plan, say).
 */
export const hostModeOf = (mode: PermissionMode): PermissionMode =>
  mode === 'auto' || mode === 'bypass' ? 'ask' : mode;

/** A workspace's controller whose chats each keep their own mode (the workspace's one controller). */
export function createWorkspaceAgent(options: AgentControllerOptions): AgentController {
  return modesPerChat(createAgentController(options), options.backend.hostPermissions);
}

/** `agent` with its chat switches and mode changes one at a time, and the host following the open chat's mode. */
export function modesPerChat(
  agent: AgentController,
  host: AgentControllerOptions['backend']['hostPermissions'],
): AgentController {
  let queue: Promise<unknown> = Promise.resolve();
  /** The newest switch asked for: one still waiting when a later one is asked for is not made. */
  let wanted = 0;
  const inOrder = <T>(step: () => Promise<T>): Promise<T> => {
    const run = queue.then(step, step);
    queue = run.catch(() => undefined);
    return run;
  };
  const followHost = async (): Promise<void> => {
    const mode = agent.state().session?.permissionMode;
    if (host === null || mode === undefined) return;
    await host.setMode(hostModeOf(mode)).catch(() => undefined);
  };
  const switching = (open: () => Promise<void>): Promise<void> => {
    const ticket = ++wanted;
    agent.abandonLoad();
    return inOrder(async () => {
      if (ticket !== wanted) return;
      await open();
      await followHost();
    });
  };
  return {
    ...agent,
    open: (sessionId, prefill) => switching(() => agent.open(sessionId, prefill)),
    switchTo: (sessionId) => switching(() => agent.switchTo(sessionId)),
    newSession: () => switching(() => agent.newSession()),
    fork: (...args) =>
      inOrder(async () => {
        const forked = await agent.fork(...args);
        await followHost();
        return forked;
      }),
    setMode: (mode) =>
      inOrder(async () => {
        await agent.setMode(mode);
        await followHost();
      }),
  };
}

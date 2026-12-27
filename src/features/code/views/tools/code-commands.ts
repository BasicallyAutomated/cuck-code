/**
 * A Code session's commands, for the one command table every composer runs (src/app/chat-surface/composer/commands.ts):
 * the desk (../AgentPanel.tsx) and the phone (../phone/PhoneChat.tsx) offer the same set from here, so a command typed
 * on a phone does what it does on the desk. `/stop` is the composer's own Stop; `/init` only where the host can open
 * the project's init review (`openInit`, the desk). Each handler answers false when it does not run now (a mode or a
 * rewind while a turn runs): the words then go as a message, as they always did.
 */
import type { Message } from '../../../../api/contract/index.ts';
import type { ChatCommandHandlers } from '../../../../app/chat-surface/composer/commands.ts';
import type { AgentController } from '../../state/agent.ts';
import { hasPartOfType } from '../../state/part-index.ts';
import { SESSION_MODES } from '../Modes.data.ts';
import { runPlanCommand } from '../plan/plan-commands.ts';

export interface CodeCommandContext {
  readonly agent: Pick<AgentController, 'setMode' | 'send' | 'rewind' | 'clear'>;
  readonly running: boolean;
  readonly messages: readonly Message[];
  readonly backendKind: 'server' | 'local';
  /** `/compact [focus]` (../tools/use-session-actions.tsx). */
  readonly compact: (focus: string) => boolean;
  /** `/model` and `/effort` (../tools/useComposerTools.ts). */
  readonly tool: (id: 'model.select' | 'model.effort', text: string) => boolean;
  /** `/loop …` (../schedules/use-loop.ts). */
  readonly loop: (text: string) => boolean;
  /** Asks to close the session's open plan (../plan/useClosePlan.ts). */
  readonly closePlan: () => void;
  /** Opens the project's `/init` review; absent: no `/init` here. */
  readonly openInit?: () => void;
}

/** Any finished reply: its conversation can go back to before it (the rewind action's rule). */
const rewindable = (message: Message): boolean => message.role === 'assistant' && message.status !== 'streaming';

export function codeCommands(context: CodeCommandContext): ChatCommandHandlers {
  const { agent, running } = context;
  const plan = {
    agent,
    running,
    backendKind: context.backendKind,
    openInit: context.openInit ?? (() => undefined),
    closePlan: context.closePlan,
  };
  return {
    compact: context.compact,
    // `/clear`: a fresh conversation in the same session (never under a running reply).
    clear: () => {
      if (running) return false;
      void agent.clear();
      return true;
    },
    model: (text) => context.tool('model.select', text),
    effort: (text) => context.tool('model.effort', text),
    mode: (text) => {
      const next = SESSION_MODES.find((candidate) => candidate.toLowerCase() === text.trim().toLowerCase());
      if (next === undefined || running) return false;
      void agent.setMode(next);
      return true;
    },
    plan: (invocation) => runPlanCommand(invocation, plan),
    ...(context.openInit === undefined ? {} : { init: (invocation) => runPlanCommand(invocation, plan) }),
    loop: (text) => !running && context.loop(text),
    // `/checkpoint rewind`: back to before the last turn (the same as its reply's rewind action).
    checkpoint: (text) => {
      if (text.trim().toLowerCase() !== 'rewind' || running) return false;
      const reply = context.messages.findLast((message) => rewindable(message) && hasPartOfType(message, 'checkpoint'));
      if (reply === undefined) return false;
      void agent.rewind(reply.clientMessageId ?? reply.id);
      return true;
    },
  };
}

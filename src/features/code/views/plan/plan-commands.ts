/**
 * The composer's planning commands (A2.24, A2.26), from the one registry (`@cuckcode/ui/commands`): `/plan [what]`
 * (`/foreplay`) switches the session to plan mode, where the gate offers only the plan, then sends the request if one
 * was typed; `/plan done` and `/plan close` (also `/plan-done`, `/afterglow`) close the session's plan, asking first
 * (2026-11-29: moving on to another feature in the same chat); `/init` (`/firstdate`) opens the project's
 * `/init` review, on a server project only (it runs in the project's sandbox). Anything else is not a planning command
 * (false: the composer handles it).
 */
import type { CommandInvocation } from '@cuckcode/ui/commands';
import type { AgentController } from '../../state/agent.ts';

export interface PlanCommandContext {
  readonly agent: Pick<AgentController, 'setMode' | 'send'>;
  readonly running: boolean;
  readonly backendKind: 'server' | 'local';
  readonly openInit: () => void;
  /** Asks to close the session's plan and closes it on a yes (../plan/useClosePlan.ts). */
  readonly closePlan: () => void;
}

/** `/plan done` and `/plan close`: what follows `/plan` that closes the plan rather than planning something. */
const CLOSE_WORDS: readonly string[] = ['done', 'close'];

export function runPlanCommand(invocation: CommandInvocation, context: PlanCommandContext): boolean {
  switch (invocation.id) {
    case 'plan.close':
      context.closePlan();
      return true;
    case 'plan.start': {
      const request = invocation.text.trim();
      if (CLOSE_WORDS.includes(request.toLowerCase())) {
        context.closePlan();
        return true;
      }
      if (context.running) return false;
      void context.agent.setMode('plan').then(() => {
        if (request !== '') void context.agent.send(request);
      });
      return true;
    }
    case 'project.init':
      if (context.backendKind !== 'server') return false;
      context.openInit();
      return true;
    default:
      return false;
  }
}

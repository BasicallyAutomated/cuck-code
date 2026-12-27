/**
 * What a LIVE turn would execute a call with (A5.13): the project's own tool host, as the session's hosting opens it
 * for a turn (server/features/sessions/hosting.ts). A replay is handed it so that "nothing was run" is checkable: the
 * replay never calls it, and a proof counts the tool hosts opened (a replay that ran one is the bug its mutant plants).
 */
import type { StepToolCall, StepToolOutcome } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { hostingOf } from '../sessions/hosting.ts';

export function projectToolExecutor(
  services: AppServices,
  principal: Principal,
  projectId: string,
  sessionId: string,
): (call: StepToolCall) => Promise<StepToolOutcome> {
  return async (call) => {
    const opened = await hostingOf(services).toolHost(principal, projectId, sessionId);
    try {
      const result = await opened.host.call({ id: call.id, tool: call.name, input: call.input });
      return result.ok
        ? { ok: true, value: result.output }
        : { ok: false, reason: 'failed', message: result.error.message };
    } finally {
      await opened.dispose();
    }
  };
}

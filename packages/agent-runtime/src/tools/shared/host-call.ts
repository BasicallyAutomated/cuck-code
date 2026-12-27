/**
 * One tool-host call from a tool, answered as the runtime's `AgentToolResult`: a refusal by the host's gate is
 * `refused` (never an error the model retries around), a missing file is `failed` with the host's own message, a
 * runtime without a tool host says so (`gap`).
 */
import type { CallEvent, ToolInput, ToolName, ToolOutput } from '@cuckcode/tool-host/protocol';
import { takeHostDenial } from '../../gate/host-denials.ts';
import type { AgentToolContext, AgentToolResult } from '../types.ts';

export async function hostCall<T extends ToolName>(
  context: AgentToolContext,
  tool: T,
  input: ToolInput<T>,
  onEvent?: (event: CallEvent) => void,
): Promise<AgentToolResult<ToolOutput<T>>> {
  const host = context.ports.toolHost;
  if (host === null) return { ok: false, reason: 'gap', message: 'this session has no tool host attached' };
  const result = await host.call(
    { tool, input },
    { signal: context.signal, ...(onEvent === undefined ? {} : { onEvent }) },
  );
  if (result.ok) return { ok: true, value: result.output };
  const { code, message, details } = result.error;
  if (code === 'permission_denied' || code === 'command_denied' || code === 'protected_path') {
    const why = (details as { readonly reason?: unknown } | undefined)?.reason;
    if (why === 'user') {
      // Who said no (../../gate/host-denials.ts): only the person's own No reads as the person's.
      const sessionId = (context.session as { readonly id?: string } | undefined)?.id;
      const denial = sessionId === undefined ? null : takeHostDenial(sessionId, tool);
      if (denial === null || denial.by === 'person')
        return {
          ok: false,
          reason: 'declined_by_person',
          message: `The person declined this; do not retry it unchanged. (${message})`,
        };
      if (denial.by === 'plan')
        return {
          ok: false,
          reason: 'refused_by_rule',
          message: `The open plan does not allow this: ${denial.why}. The person did not decline it; check the plan with get_plan.`,
        };
      return {
        ok: false,
        reason: 'refused_by_rule',
        message: `Refused (not by the person): ${denial.why}. Do not retry it unchanged.`,
      };
    }
    if (why === 'no_prompt')
      return {
        ok: false,
        reason: 'awaiting_approval',
        message: `Waiting for the person's approval: nobody could be asked yet, so it did not run; it is not hung. (${message})`,
      };
    return {
      ok: false,
      reason: 'refused_by_rule',
      message: `A rule refused this (${message}); do not retry it unchanged.`,
    };
  }
  if (code === 'invalid_input') return { ok: false, reason: 'invalid', message };
  return { ok: false, reason: 'failed', message: `${code}: ${message}` };
}

/**
 * A write's `review`, passed on to the model with the tool's answer: set when the person's review of the write (the
 * engine's per-hunk review) left part of it out or noted a hunk, saying what was and was not written.
 */
export const reviewOf = (written: { readonly review?: string }): { readonly review?: string } =>
  written.review === undefined ? {} : { review: written.review };

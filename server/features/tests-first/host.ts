/**
 * Tests-first's gate on a session's tool host (A5.10): before an edit (`fs.write`, `fs.edit`, `fs.move`,
 * `fs.delete`) reaches the host, the mode decides it (`TestsFirstService.gate`): in `writing` only test files, nothing
 * while the card waits, never an approved test while implementing. A refused edit is the host's `permission_denied`
 * with the policy's reason, which the model reads as the call's result. Reads and commands pass (a command is how the
 * tests run; a source change made through one is caught at the proof and by the integrity check).
 *
 * Wrapped where the session's host is built (../sessions/service.ts), so the subagents' shared view of it is gated too.
 */
import type { ToolHostPort } from '@cuckcode/agent-runtime';
import type { ToolInput, ToolName, ToolResult } from '../../../packages/tool-host/src/protocol/tools.ts';
import type { GateCall } from './service.ts';
import type { TestsFirstVerdict } from '@cuckcode/agent-runtime';

type ToolCall = { [N in ToolName]: { readonly tool: N; readonly input: ToolInput<N> } }[ToolName];

/** The files an edit names, or null when the call is not an edit. */
export function editedPaths(call: ToolCall): readonly string[] | null {
  switch (call.tool) {
    case 'fs.write':
    case 'fs.edit':
    case 'fs.delete':
      return [call.input.path];
    case 'fs.move':
      return [call.input.from, call.input.to];
    default:
      return null;
  }
}

export function testsFirstHost<H extends ToolHostPort>(
  inner: H,
  gate: (call: GateCall) => Promise<TestsFirstVerdict>,
): H {
  async function call<T extends ToolName>(
    request: { readonly tool: T; readonly input: ToolInput<T> },
    options: Parameters<ToolHostPort['call']>[1],
  ): Promise<ToolResult<T>> {
    const paths = editedPaths(request as ToolCall);
    if (paths === null) return inner.call(request, options);
    const verdict = await gate({ readOnly: false, effect: 'edit', paths });
    if (verdict.allow) return inner.call(request, options);
    return {
      ok: false,
      error: { code: 'permission_denied', message: verdict.reason, details: { reason: 'tests-first' } },
    };
  }
  return { ...inner, call };
}

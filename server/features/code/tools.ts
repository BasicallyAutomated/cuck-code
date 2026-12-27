/**
 * Calling the project's tool host from an endpoint: one call, its failure as the API error the mock answers for the
 * same tool error (src/api/worker/mock/code-workspace.ts › TOOL_TO_API; ./tools.test.ts keeps the two equal).
 */
import type { ApiErrorCode } from '../../../src/api/contract/index.ts';
import type { CallContext, ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import type { ToolErrorCode } from '../../../packages/tool-host/src/protocol/errors.ts';
import type { ToolError } from '../../../packages/tool-host/src/protocol/errors.ts';
import type { ToolInput, ToolName, ToolOutput } from '../../../packages/tool-host/src/protocol/tools.ts';
import { HttpError } from '../../core/errors.ts';

export const TOOL_ERROR_TO_API: Readonly<Record<ToolErrorCode, ApiErrorCode>> = {
  invalid_input: 'validation',
  unknown_tool: 'validation',
  unsupported: 'validation',
  not_found: 'not_found',
  already_exists: 'conflict',
  not_a_directory: 'validation',
  is_a_directory: 'validation',
  outside_root: 'forbidden',
  protected_path: 'forbidden',
  permission_denied: 'forbidden',
  command_denied: 'forbidden',
  conflict: 'conflict',
  edit_no_match: 'validation',
  edit_ambiguous: 'validation',
  patch_failed: 'validation',
  binary_file: 'validation',
  too_large: 'validation',
  timeout: 'timeout',
  cancelled: 'cancelled',
  git_error: 'validation',
  not_a_repository: 'validation',
  io_error: 'server',
  protocol_error: 'validation',
  internal: 'server',
};

let next = 0;

export type TypedResult<T extends ToolName> =
  { readonly ok: true; readonly output: ToolOutput<T> } | { readonly ok: false; readonly error: ToolError };

/** One tool call with the caller's consent (`grant`), its result typed by the tool. Never throws. */
export async function callTool<T extends ToolName>(
  host: ToolHost,
  tool: T,
  input: ToolInput<T>,
  context: Omit<CallContext, 'grant'> = {},
): Promise<TypedResult<T>> {
  next += 1;
  const result = await host.call({ id: `rest-${String(next)}`, tool, input }, { ...context, grant: true });
  return result.ok ? { ok: true, output: result.output } : { ok: false, error: result.error };
}

/** Runs one tool with the caller's consent (`grant`); a failure throws the matching HttpError. */
export async function runTool<T extends ToolName>(
  host: ToolHost,
  tool: T,
  input: ToolInput<T>,
  context: Omit<CallContext, 'grant'> = {},
): Promise<ToolOutput<T>> {
  const result = await callTool(host, tool, input, context);
  if (result.ok) return result.output;
  const detail = result.error.details?.['stderr'];
  const message =
    typeof detail === 'string' && detail !== '' ? `${result.error.message}: ${detail}` : result.error.message;
  throw new HttpError(TOOL_ERROR_TO_API[result.error.code], message);
}

/**
 * Claude Code's headless stream-JSON lines, as its documentation shows them (`claude -p --output-format stream-json
 * --verbose`): the shapes the stand-in prints and the parser is tested on. One place, so the two cannot drift.
 */
export const initLine = (sessionId: string, model: string) => ({
  type: 'system',
  subtype: 'init',
  session_id: sessionId,
  model,
  cwd: process.cwd(),
  tools: ['Bash', 'Read', 'Edit'],
  permissionMode: 'default',
  apiKeySource: 'none',
});

export const assistantText = (text: string) => ({
  type: 'assistant',
  message: { id: 'msg_1', type: 'message', role: 'assistant', content: [{ type: 'text', text }] },
  session_id: 'unused',
});

export const assistantToolUse = (id: string, name: string, input: object) => ({
  type: 'assistant',
  message: { id: 'msg_2', type: 'message', role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
  session_id: 'unused',
});

export const toolResult = (toolUseId: string, content: string, isError: boolean) => ({
  type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content, is_error: isError }] },
  session_id: 'unused',
});

export const resultLine = (sessionId: string, totalCostUsd: number, inputTokens: number, outputTokens: number) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  duration_ms: 12,
  num_turns: 1,
  result: 'ok',
  session_id: sessionId,
  total_cost_usd: totalCostUsd,
  usage: { input_tokens: inputTokens, output_tokens: outputTokens, cache_read_input_tokens: 0 },
});

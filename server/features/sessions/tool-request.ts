/**
 * A client-hosted session's tool call as it travels through the live registry (./client-host.ts): an internal part,
 * which the reply's stream sends as a `tool.request` event (./view.ts) and the saved transcript leaves out
 * (./cards.ts). Pure.
 */
import type { CodeToolCall } from '../../../src/api/contract/index.ts';

/** The internal part a client tool request travels as in the live registry (./view.ts sends it as `tool.request`). */
export const TOOL_REQUEST_PART = 'tool_request';

export interface ToolRequestPart {
  readonly type: typeof TOOL_REQUEST_PART;
  readonly id: string;
  readonly call: CodeToolCall;
}

export const isToolRequestPart = (part: unknown): part is ToolRequestPart =>
  typeof part === 'object' && part !== null && (part as { type?: unknown }).type === TOOL_REQUEST_PART;

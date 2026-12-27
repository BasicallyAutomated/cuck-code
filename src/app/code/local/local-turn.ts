/**
 * One agent turn in local mode — "remote model, local tools": send the message to a client-hosted session
 * (`toolHost: 'client'`), stream the reply, run each `tool.request` on the desktop app's tool host (the granted
 * folder, `Platform.localTools`), and post each result back with `submitCodeToolResult` until the reply ends. The
 * server never touches the user's files; the local host enforces the security model and asks the user (its
 * `permission` events, see ./permissions.ts). The Code tab and anything else that runs local sessions use this.
 */
import type { ApiClient } from '../../../api/index.ts';
import type {
  CodeEffort,
  CodeMessageContext,
  CodeToolResult,
  StreamLifecycleEvent,
  StreamOutcome,
  ToolErrorCode,
} from '../../../api/contract/index.ts';
import { uuidv7 } from '../../../lib/uuid.ts';
import type { LocalToolSession } from '../../../platform/index.ts';
import type { CallEvent, ToolResult } from '../../../../packages/tool-host/src/protocol/index.ts';
import { isToolErrorCode } from '../../../../packages/tool-host/src/protocol/errors.ts';

export interface LocalTurnOptions {
  readonly api: Pick<ApiClient, 'sendCodeMessage' | 'submitCodeToolResult'>;
  readonly sessionId: string;
  readonly content: string;
  /** The message's client ids (default: new ones). The assistant's is the render document its text streams to. */
  readonly clientMessageId?: string;
  readonly assistantClientMessageId?: string;
  /** What the user is looking at (open files, a selection). */
  readonly context?: CodeMessageContext;
  /**
   * The model and effort picked for the session (`SendCodeMessageRequest.modelId` / `effort`): sent with the message
   * like the server-hosted path does (absent: the session's saved choice, then routing; 2026-11-25 this path sent none).
   */
  readonly modelId?: string;
  readonly effort?: CodeEffort;
  /** The page reads `message.activity` (`SendCodeMessageRequest.liveActivity`). */
  readonly liveActivity?: boolean;
  /** The tool host on the project's granted folder. */
  readonly tools: LocalToolSession;
  /** Lifecycle events and parts (plan, file edits, commands, test runs, checkpoints). */
  readonly onEvent?: (event: StreamLifecycleEvent) => void;
  /** Live output of a tool the local host runs (a command's stdout/stderr, test cases). */
  readonly onToolEvent?: (callId: string, event: CallEvent) => void;
  readonly signal?: AbortSignal;
}

/** A tool host's result in the API's shape (`submitCodeToolResult`): the error's message stays developer-facing. */
export function toCodeToolResult(result: ToolResult): CodeToolResult {
  if (result.ok) return { ok: true, output: result.output as unknown as Readonly<Record<string, unknown>> };
  const code: ToolErrorCode = isToolErrorCode(result.error.code) ? result.error.code : 'internal';
  return { ok: false, error: { code, message: result.error.message } };
}

export async function runLocalTurn(options: LocalTurnOptions): Promise<StreamOutcome> {
  const toolRuns = new AbortController();
  const pending: Promise<unknown>[] = [];
  const handle = options.api.sendCodeMessage(
    options.sessionId,
    {
      clientMessageId: options.clientMessageId ?? uuidv7(),
      assistantClientMessageId: options.assistantClientMessageId ?? uuidv7(),
      content: options.content,
      ...(options.modelId === undefined ? {} : { modelId: options.modelId }),
      ...(options.effort === undefined ? {} : { effort: options.effort }),
      ...(options.liveActivity === true ? { liveActivity: true } : {}),
      ...(options.context === undefined ? {} : { context: options.context }),
    },
    {
      onEvent: (event) => {
        options.onEvent?.(event);
        if (event.type !== 'tool.request') return;
        const { call } = event;
        const run = (async () => {
          const result = await options.tools.call(
            { id: call.id, tool: call.tool, input: call.input },
            {
              signal: toolRuns.signal,
              onEvent: (toolEvent) => {
                options.onToolEvent?.(call.id, toolEvent);
              },
            },
          );
          await options.api.submitCodeToolResult(options.sessionId, {
            callId: call.id,
            result: toCodeToolResult(result),
          });
        })();
        pending.push(run.catch(() => undefined));
      },
    },
  );
  const stop = () => {
    toolRuns.abort();
    handle.cancel();
  };
  if (options.signal?.aborted === true) stop();
  else options.signal?.addEventListener('abort', stop, { once: true });
  try {
    const outcome = await handle.done;
    toolRuns.abort();
    await Promise.all(pending);
    return outcome;
  } finally {
    options.signal?.removeEventListener('abort', stop);
  }
}

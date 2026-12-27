/**
 * One agent turn, "remote model, local tools": send the message, stream the reply, and — for a client-hosted
 * session — run each `tool.request` on the local tool host (packages/tool-host: the Node host on the user's folder,
 * or the in-memory host) and post its result back, until the reply ends. The local host enforces the security
 * model and asks its own controller (the CLI's prompt) for permission; the server never runs anything here.
 *
 *   const outcome = await runAgentTurn(client, { sessionId, content: 'fix the failing test', toolHost: host,
 *     onEvent: (event) => render(event), onText: (delta) => process.stdout.write(delta) });
 */
import type {
  CodeEffort,
  CodeToolResult,
  MessagePart,
  StreamLifecycleEvent,
  StreamOutcome,
} from '../../../src/api/contract/index.ts';
import type { CallEvent, ToolResult } from '../../tool-host/src/protocol/tools.ts';
import type { SdkClient } from './client.ts';

/** Anything that runs tool calls: an in-process ToolHost, a RemoteToolHost (another process), a test double. */
export interface LocalToolHost {
  call(
    call: { readonly id: string; readonly tool: string; readonly input: unknown },
    context?: { readonly signal?: AbortSignal; readonly onEvent?: (event: CallEvent) => void },
  ): Promise<ToolResult>;
}

export interface AgentTurnOptions {
  readonly sessionId: string;
  readonly content: string;
  /** Required for client-hosted sessions; a server-hosted session never sends tool requests. */
  readonly toolHost?: LocalToolHost;
  /** Lifecycle events and parts (plan, file edits, commands, permission requests, test runs, checkpoints). */
  readonly onEvent?: (event: StreamLifecycleEvent) => void;
  /** The reply's text as it streams. */
  readonly onText?: (delta: string) => void;
  /** Live output of a tool the local host runs (a command's stdout/stderr). */
  readonly onToolEvent?: (callId: string, event: CallEvent) => void;
  readonly signal?: AbortSignal;
  readonly modelId?: string;
  /** How hard the model thinks for this reply (A2.17); absent: the router's choice. */
  readonly effort?: CodeEffort;
}

/** A tool host's result in the API's shape (`submitCodeToolResult`). */
export function toCodeToolResult(result: ToolResult): CodeToolResult {
  return result.ok
    ? { ok: true, output: result.output as unknown as Readonly<Record<string, unknown>> }
    : { ok: false, error: { code: result.error.code, message: result.error.message } };
}

/** Parts of the final reply, by type (for summaries: what was edited, run, tested). */
export function partsOf(outcome: StreamOutcome): readonly MessagePart[] {
  const message = outcome.kind === 'error' ? outcome.partial : outcome.message;
  return message?.parts ?? [];
}

export async function runAgentTurn(client: SdkClient, options: AgentTurnOptions): Promise<StreamOutcome> {
  const docId = crypto.randomUUID();
  const offText = options.onText ? client.onDelta(docId, options.onText) : () => undefined;
  const toolRuns = new AbortController();
  const pending: Promise<unknown>[] = [];
  try {
    const handle = client.api.sendCodeMessage(
      options.sessionId,
      {
        clientMessageId: crypto.randomUUID(),
        assistantClientMessageId: docId,
        content: options.content,
        ...(options.modelId === undefined ? {} : { modelId: options.modelId }),
        ...(options.effort === undefined ? {} : { effort: options.effort }),
      },
      {
        onEvent: (event) => {
          options.onEvent?.(event);
          if (event.type !== 'tool.request') return;
          const { call } = event;
          const run = (async () => {
            const result: ToolResult = options.toolHost
              ? await options.toolHost.call(
                  { id: call.id, tool: call.tool, input: call.input },
                  {
                    signal: toolRuns.signal,
                    onEvent: (toolEvent) => {
                      options.onToolEvent?.(call.id, toolEvent);
                    },
                  },
                )
              : { ok: false, error: { code: 'unsupported', message: 'no local tool host' } };
            await client.api.submitCodeToolResult(options.sessionId, {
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
    options.signal?.addEventListener('abort', stop, { once: true });
    // A listener added after the abort never fires: a signal already aborted stops the turn now.
    if (options.signal?.aborted === true) stop();
    const outcome = await handle.done;
    toolRuns.abort();
    await Promise.all(pending);
    return outcome;
  } finally {
    offText();
  }
}

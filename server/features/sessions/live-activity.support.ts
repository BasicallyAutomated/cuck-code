/**
 * The slow stand-in for the live-activity proof (./verify-live-activity.test.ts): a model that reasons slowly (small
 * deltas, no line breaks, the way Qwen streams `reasoning_content` on llama.cpp), then decides on a command that runs
 * for a while, then answers; and a client that reads the reply's event stream over a REAL socket and notes when each
 * event arrived (inject would hand back the whole body at the end, hiding every silence).
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import type { StreamEvent } from '../../../src/api/contract/index.ts';

export interface SlowScript {
  /** How long the first call reasons, in ms (owner's case: 20 s). */
  readonly thinkMs: number;
  /** One reasoning delta every this many ms. */
  readonly deltaEveryMs: number;
  /** How long the command runs, in seconds (owner's case: 15 s). */
  readonly commandSeconds: number;
  /** How long the model spends writing the command's arguments, in ms. */
  readonly argsMs: number;
  /** How long the reviewer (`auto` mode's gate, asked through the same model with no tools) takes to allow, in ms. */
  readonly reviewMs: number;
}

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** When the model sent its first reasoning delta (ms, the wall clock): the test measures from it. */
export const scriptClock = { firstDeltaAt: 0, toolStartedAt: 0, toolEndedAt: 0 };

/** Reason (small deltas), decide on `sleep N` (its arguments streamed), then, after the result, answer. */
export function slowModel(script: SlowScript): ModelPort {
  return {
    async *stream(request): AsyncGenerator<ModelEvent> {
      // No tools offered: the reviewer asking whether the command may run. It thinks a while, then allows.
      if (request.tools.length === 0) {
        await pause(script.reviewMs);
        yield { type: 'text.delta', text: '{"verdict":"allow"}' };
        yield { type: 'done', stopReason: 'end_turn', modelId: 'slow', tier: 'fast', usage, hops: [] };
        return;
      }
      const answered = request.messages.flatMap((m) => m.content).some((part) => part.type === 'tool_result');
      if (answered) {
        yield { type: 'thinking.delta', text: 'The command finished. ' };
        await pause(script.deltaEveryMs);
        yield { type: 'text.delta', text: 'Done: it slept.' };
        yield { type: 'done', stopReason: 'end_turn', modelId: 'slow', tier: 'standard', usage, hops: [] };
        return;
      }
      const deltas = Math.max(1, Math.round(script.thinkMs / script.deltaEveryMs));
      for (let at = 0; at < deltas; at += 1) {
        if (at === 0) scriptClock.firstDeltaAt = Date.now();
        yield { type: 'thinking.delta', text: `step${String(at)} ` };
        await pause(script.deltaEveryMs);
      }
      // Not a bare `sleep`: Auto now allows plain waits in code without asking the reviewer (cc/reviewer-context), and
      // this script exists to show the reviewer's wait on screen, so the command must go to the reviewer.
      const command = `sleep ${String(script.commandSeconds)} && touch live-activity.out`;
      const args = JSON.stringify({ command });
      const pieces = 6;
      // `argsMs` 0: the model sends its call whole (an older provider, the baseline measurement).
      if (script.argsMs > 0)
        yield { type: 'tool_use.delta', index: 0, id: 'call-sleep', name: 'run_command', input: '' };
      for (let at = 1; script.argsMs > 0 && at <= pieces; at += 1) {
        await pause(script.argsMs / pieces);
        yield {
          type: 'tool_use.delta',
          index: 0,
          id: 'call-sleep',
          name: 'run_command',
          input: args.slice(0, Math.ceil((args.length * at) / pieces)),
        };
      }
      yield { type: 'tool_use', id: 'call-sleep', name: 'run_command', input: { command } };
      yield { type: 'done', stopReason: 'tool_use', modelId: 'slow', tier: 'standard', usage, hops: [] };
    },
  };
}

export interface Arrival {
  /** ms since the request was sent. */
  readonly at: number;
  /** The wall clock when it arrived (compared with `scriptClock`). */
  readonly wall: number;
  readonly event: StreamEvent;
}

/** POSTs `body` to `url` and returns every SSE event with the time it arrived (the socket's own chunks). */
export async function timedStream(
  url: string,
  token: string,
  body: unknown,
  onEvent: (arrival: Arrival) => void = () => undefined,
  headers: Readonly<Record<string, string>> = {},
): Promise<Arrival[]> {
  const sent = Date.now();
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'text/event-stream',
      ...headers,
    },
    body: JSON.stringify(body),
  });
  if (response.body === null) throw new Error(`no body (${String(response.status)})`);
  const out: Arrival[] = [];
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    const wall = Date.now();
    const at = wall - sent;
    buffer += decoder.decode(chunk, { stream: true });
    for (;;) {
      const end = buffer.indexOf('\n\n');
      if (end < 0) break;
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      for (const line of frame.split('\n'))
        if (line.startsWith('data: ')) {
          const arrival = { at, wall, event: JSON.parse(line.slice(6)) as StreamEvent };
          out.push(arrival);
          onEvent(arrival);
        }
    }
  }
  return out;
}

/** One line per event, for the measurement log. */
export function describeArrival({ at, event }: Arrival): string {
  const head = `${String(at).padStart(6)} ms  ${event.type}`;
  if (event.type === 'message.part') {
    const part = event.part as { type: string; text?: string; name?: string; status?: string; input?: string };
    const what =
      part.type === 'thinking'
        ? `thinking[${String(event.index)}] ${String(part.text?.length ?? 0)} chars`
        : part.type === 'tool_call'
          ? `tool_call ${part.name ?? ''} ${part.input ?? ''}`
          : `${part.type}${part.status === undefined ? '' : ` ${part.status}`}`;
    return `${head}  ${what}`;
  }
  if (event.type === 'message.activity') return `${head}  ${JSON.stringify(event.activity)}`;
  return head;
}

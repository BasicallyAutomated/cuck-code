/**
 * The replay's model (A5.13): `ReplayModel` over the session's own ROUTED model call, the one a live turn makes
 * (server/features/sessions/hosting.ts `hostingOf(services).model(principal)`: billed to the person's pooled account
 * under the replay session's ledger context). A port, so the routing and ladder files stay untouched: the replay hands
 * it the model it chose and reads back text and tool calls.
 *
 * The model is offered the tools the recording has answers for (their names; the recording is the only thing that
 * answers), and sees each answered call as a tool result, so it can take another road than the original did.
 */
import type {
  LedgerContext,
  ModelMessage,
  ModelPort,
  ModelToolSpec,
  RecordedToolResult,
  StepToolCall,
  StepToolOutcome,
} from '@cuckcode/agent-runtime';
import type { ReplayModel, ReplayModelInput } from './replay.ts';

export const REPLAY_SYSTEM = [
  'You are re-running a recorded coding session with the same task.',
  'Every tool call you make is answered from the recording of the original run; nothing is executed.',
  'A call the recording has no answer for comes back as a gap. Work toward the task; stop when it is done.',
].join(' ');

/** The tools a replay offers: one per name the recording answers, in first-seen order. */
export function replayTools(recordings: readonly RecordedToolResult[]): readonly ModelToolSpec[] {
  const names = [...new Set(recordings.map((r) => r.call.name))];
  return names.map((name) => ({
    name,
    description: `The recorded ${name} tool: answered from the original run, never executed.`,
    inputSchema: { type: 'object', additionalProperties: true },
  }));
}

const resultText = (outcome: StepToolOutcome): string =>
  outcome.ok ? (typeof outcome.value === 'string' ? outcome.value : JSON.stringify(outcome.value)) : outcome.message;

function messagesOf(input: ReplayModelInput): readonly ModelMessage[] {
  const messages: ModelMessage[] = [{ role: 'user', content: [{ type: 'text', text: input.prompt }] }];
  for (const answered of input.history) {
    messages.push({
      role: 'assistant',
      content: [{ type: 'tool_use', id: answered.call.id, name: answered.call.name, input: answered.call.input }],
    });
    messages.push({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          toolUseId: answered.call.id,
          content: resultText(answered.outcome),
          isError: !answered.outcome.ok,
        },
      ],
    });
  }
  return messages;
}

export interface RoutedReplayModelOptions {
  readonly model: ModelPort;
  /** The model asked for; null lets the router pick (the answer names the one that ran). */
  readonly modelId: string | null;
  readonly ledger: LedgerContext;
  readonly tools: readonly ModelToolSpec[];
  readonly signal: AbortSignal;
}

/** A model step as the replay saw it: what was said, what was called, and which model said it. */
export interface ReplayModelStep {
  readonly text: string;
  readonly toolCalls: readonly StepToolCall[];
  readonly modelId: string | null;
}

export function routedReplayModel(
  options: RoutedReplayModelOptions,
): ReplayModel & { readonly steps: ReplayModelStep[] } {
  const steps: ReplayModelStep[] = [];
  return {
    id: options.modelId ?? 'default',
    steps,
    async step(input) {
      let text = '';
      let modelId: string | null = options.modelId;
      const toolCalls: StepToolCall[] = [];
      for await (const event of options.model.stream({
        ledger: options.ledger,
        tier: null,
        modelId: options.modelId,
        system: REPLAY_SYSTEM,
        messages: messagesOf(input),
        tools: options.tools,
        signal: options.signal,
      })) {
        if (event.type === 'text.delta') text += event.text;
        else if (event.type === 'tool_use') toolCalls.push({ id: event.id, name: event.name, input: event.input });
        else if (event.type === 'done') modelId = event.modelId;
      }
      steps.push({ text, toolCalls, modelId });
      return { text, toolCalls };
    },
  };
}

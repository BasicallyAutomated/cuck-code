/**
 * The the app side of the recorded provider (./recording.ts): a model port that, on its first call of a turn, asks
 * the REAL tools to write the recorded files (`write_file` with `overwrite`; a command first when the answer asks a
 * person), and on the next call ends the turn. Its usage is the recorded tokens, once per turn. No vendor.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { recordedAnswer, type BenchRecording } from './recording.ts';

const done = (
  stopReason: Extract<ModelEvent, { type: 'done' }>['stopReason'],
  modelId: string,
  usage: { readonly input: number; readonly output: number },
): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId,
  tier: null,
  usage: { inputTokens: usage.input, outputTokens: usage.output, cacheReadTokens: 0, cacheWriteTokens: 0 },
  hops: [],
});

const promptText = (request: ModelRequest): string =>
  request.messages
    .filter((message) => message.role === 'user')
    .flatMap((message) => message.content)
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('\n');

export function recordedModel(recording: BenchRecording): ModelPort {
  return {
    async *stream(request) {
      await Promise.resolve();
      const modelId = request.modelId ?? 'unknown';
      const found = recordedAnswer(recording, 'app', modelId, promptText(request));
      const results = request.messages.flatMap((message) => message.content).filter((p) => p.type === 'tool_result');
      if (found === null) {
        yield { type: 'text.delta', text: 'no recorded answer' };
        yield done('end_turn', modelId, { input: 0, output: 0 });
        return;
      }
      if (results.length === 0) {
        if (found.ask === true)
          yield { type: 'tool_use', id: 'rec-ask', name: 'run_command', input: { command: 'node --version' } };
        for (const [index, [file, content]] of Object.entries(found.files).entries())
          yield {
            type: 'tool_use',
            id: `rec-${String(index)}`,
            name: 'write_file',
            input: { path: file, content, overwrite: true },
          };
        yield done('tool_use', modelId, found.usage);
        return;
      }
      yield { type: 'text.delta', text: 'done' };
      yield done('end_turn', modelId, { input: 0, output: 0 });
    },
  };
}

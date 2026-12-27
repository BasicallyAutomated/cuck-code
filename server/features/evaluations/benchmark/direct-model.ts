/**
 * The model the benchmark CLI (scripts/benchmark.ts) gives the app: the vendor's own API with a key from the
 * environment, through the same provider adapters every call uses (server/core/llm), and nothing in between. It is
 * NOT billed through pools and writes no ledger row: the benchmark measures a harness, and OpenCode, run beside it,
 * gets the same key straight. The app's own runs use the billed port instead (../model.ts).
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import type { Catalogue } from '@cuckcode/model-routing';
import { providerForAccount } from '../../../core/llm/account-provider.ts';
import type { Secret } from '../../../core/secrets/secret.ts';
import { toWireMessages } from '../../engine/model-port.ts';

const STOP: Readonly<Record<string, Extract<ModelEvent, { type: 'done' }>['stopReason']>> = {
  stop: 'end_turn',
  length: 'max_tokens',
  tool_calls: 'tool_use',
  filtered: 'refusal',
  other: 'end_turn',
};

function parseInput(text: string): unknown {
  try {
    return JSON.parse(text === '' ? '{}' : text) as unknown;
  } catch {
    return { _unparsed: text };
  }
}

/** A port over the vendor of each catalogue model, with `keyFor(vendor)`'s key; a model it has no key for throws. */
export function directModelPort(
  catalogue: Catalogue,
  keyFor: (vendor: string) => Secret | null,
  maxOutputTokens = 8192,
): ModelPort {
  return {
    async *stream(request) {
      const modelId = request.modelId ?? '';
      const entry = catalogue.get(modelId);
      if (entry === undefined) throw new Error(`${modelId} is not in the catalogue`);
      const provider = providerForAccount({ vendor: entry.vendor, secret: keyFor(entry.vendor) });
      if (provider === null) throw new Error(`no key for ${entry.vendor} in the environment`);
      let stopReason: Extract<ModelEvent, { type: 'done' }>['stopReason'] = 'end_turn';
      let inputTokens = 0;
      let outputTokens = 0;
      for await (const event of provider.stream({
        model: entry.vendorModel,
        ...(request.system === '' ? {} : { system: request.system }),
        messages: toWireMessages(request),
        maxOutputTokens: Math.min(maxOutputTokens, entry.maxOutputTokens),
        ...(request.tools.length === 0 ? {} : { tools: request.tools }),
        signal: request.signal,
      })) {
        switch (event.type) {
          case 'text':
            yield { type: 'text.delta', text: event.text };
            break;
          case 'thinking':
            yield { type: 'thinking.delta', text: event.text };
            break;
          case 'tool_call':
            yield { type: 'tool_use', id: event.id, name: event.name, input: parseInput(event.input) };
            break;
          case 'usage':
            inputTokens = event.inputTokens;
            outputTokens = event.outputTokens;
            break;
          case 'done':
            stopReason = request.signal.aborted ? 'cancelled' : (STOP[event.reason] ?? 'end_turn');
            break;
        }
      }
      yield {
        type: 'done',
        stopReason,
        modelId,
        tier: null,
        usage: { inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 },
        hops: [],
      };
    },
  };
}

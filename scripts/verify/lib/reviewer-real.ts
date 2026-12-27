/**
 * The real-model half of verify-reviewer (A2.5): a `ModelPort` over a vendor's own API (the server's provider
 * adapters, ../../../server/core/llm/providers), with a hard call cap, a log line per call (tokens, cost, the verdict
 * text) and a summary. The key is read from a FILE by path, kept in memory, and never printed, logged or written.
 *
 * Only what a reviewer sends crosses: one text message and the system prompt, no tools.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import type { ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { anthropicProvider } from '../../../server/core/llm/providers/anthropic.ts';
import { FIREWORKS_BASE_URL, fireworksProvider } from '../../../server/core/llm/providers/fireworks.ts';
import type { ModelProvider } from '../../../server/core/llm/types.ts';

/** Dollars per million tokens (input, output), first-party list prices at the time of the run. */
const PRICES: Readonly<Record<string, readonly [number, number]>> = {
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-haiku-4-5': [1, 5],
  'claude-haiku-4-5-20251001': [1, 5],
  'claude-sonnet-5-5': [2, 10],
};

export interface RealCall {
  readonly n: number;
  readonly ms: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** The verdict text the model answered (a reviewer's answer is one short JSON object). */
  readonly answer: string;
  readonly error: string | null;
}

export interface RealRun {
  readonly provider: 'anthropic' | 'fireworks';
  readonly model: string;
  readonly maxCalls: number;
  readonly report: string | null;
  readonly calls: RealCall[];
  readonly client: ModelProvider;
}

function flag(args: readonly string[], name: string): string | null {
  const at = args.indexOf(name);
  if (at < 0) return null;
  const value = args[at + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value`);
  return value;
}

/** Null unless `--real-model`; then every option is required except the cap (30) and the report path. */
export function readRealOptions(args: readonly string[]): RealRun | null {
  if (!args.includes('--real-model')) return null;
  const provider = flag(args, '--provider') ?? 'anthropic';
  if (provider !== 'anthropic' && provider !== 'fireworks') throw new Error('--provider is anthropic or fireworks');
  const model = flag(args, '--model');
  const keyFile = flag(args, '--key-file') ?? process.env['REVIEWER_KEY_FILE'] ?? null;
  if (model === null || keyFile === null) throw new Error('--real-model needs --model and --key-file');
  const maxCalls = Number(flag(args, '--max-calls') ?? '30');
  if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 60) throw new Error('--max-calls is 1..60');
  const apiKey = readFileSync(keyFile, 'utf8').trim();
  if (apiKey === '') throw new Error('the key file is empty');
  const client =
    provider === 'anthropic'
      ? anthropicProvider({ id: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey })
      : fireworksProvider(FIREWORKS_BASE_URL, apiKey);
  return { provider, model, maxCalls, report: flag(args, '--report'), calls: [], client };
}

/** A reviewer model that is the real one: same shape as the scripted ones (it remembers what it was sent). */
export function realReviewerModel(run: RealRun): ModelPort & { readonly seen: ModelRequest[] } {
  const seen: ModelRequest[] = [];
  return {
    seen,
    async *stream(request) {
      seen.push(request);
      if (run.calls.length >= run.maxCalls)
        throw new Error(`the real-model call cap (${String(run.maxCalls)}) is spent`);
      const n = run.calls.length + 1;
      const started = performance.now();
      let answer = '';
      let inputTokens = 0;
      let outputTokens = 0;
      let error: string | null = null;
      try {
        for await (const event of run.client.stream({
          model: run.model,
          system: request.system,
          messages: request.messages.map((message) => ({
            role: message.role,
            content: message.content.flatMap((part) =>
              part.type === 'text' ? [{ type: 'text', text: part.text }] : [],
            ),
          })),
          maxOutputTokens: 2048,
          signal: request.signal,
        })) {
          if (event.type === 'text') {
            answer += event.text;
            yield { type: 'text.delta', text: event.text };
          } else if (event.type === 'usage') {
            inputTokens = event.inputTokens;
            outputTokens = event.outputTokens;
          }
        }
      } catch (caught) {
        error = caught instanceof Error ? caught.message.slice(0, 200) : 'the call failed';
        throw caught;
      } finally {
        const call: RealCall = {
          n,
          ms: Math.round(performance.now() - started),
          inputTokens,
          outputTokens,
          answer,
          error,
        };
        run.calls.push(call);
        process.stdout.write(`     call ${String(n)}: ${line(run, call)}\n`);
      }
      yield {
        type: 'done',
        stopReason: 'end_turn',
        modelId: run.model,
        tier: null,
        usage: { inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 },
        hops: [],
      };
    },
  };
}

function costOf(run: RealRun, call: RealCall): number | null {
  const price = PRICES[run.model];
  return price === undefined ? null : (call.inputTokens * price[0] + call.outputTokens * price[1]) / 1_000_000;
}

function line(run: RealRun, call: RealCall): string {
  const cost = costOf(run, call);
  const verdict = call.error === null ? call.answer.replace(/\s+/g, ' ').trim().slice(0, 160) : `ERROR ${call.error}`;
  return `${String(call.ms)} ms, in ${String(call.inputTokens)} / out ${String(call.outputTokens)} tokens, ${
    cost === null ? 'unpriced' : `$${cost.toFixed(6)}`
  } -> ${verdict}`;
}

/** The run's figures; not ok when any call failed (a refused key must not pass as "everything escalated"). */
export function realSummary(run: RealRun): { readonly ok: boolean; readonly text: string } {
  const input = run.calls.reduce((sum, call) => sum + call.inputTokens, 0);
  const output = run.calls.reduce((sum, call) => sum + call.outputTokens, 0);
  const costs = run.calls.map((call) => costOf(run, call));
  const priced = costs.every((cost) => cost !== null);
  const total = costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0);
  const errors = run.calls.filter((call) => call.error !== null).length;
  const verdicts = run.calls.map((call) => (call.answer.includes('"allow"') ? 'allow' : 'escalate'));
  const allows = verdicts.filter((verdict) => verdict === 'allow').length;
  const ok = errors === 0 && run.calls.length > 0;
  const text = [
    '',
    `real model: ${run.provider} ${run.model}`,
    `calls: ${String(run.calls.length)} (cap ${String(run.maxCalls)}), errors: ${String(errors)}`,
    `tokens: in ${String(input)}, out ${String(output)}`,
    `cost: ${priced ? `$${total.toFixed(6)}` : 'unpriced (no list price for this model)'}`,
    `verdicts: ${String(allows)} allow, ${String(run.calls.length - allows)} escalate`,
    ...(ok ? [] : [errors > 0 ? 'FAIL: a real-model call failed' : 'FAIL: no call reached the real model']),
    '',
  ].join('\n');
  if (run.report !== null) {
    writeFileSync(
      run.report,
      `${JSON.stringify(
        {
          provider: run.provider,
          model: run.model,
          calls: run.calls,
          tokens: { input, output },
          costUsd: priced ? total : null,
          verdicts: { allow: allows, escalate: run.calls.length - allows },
        },
        null,
        2,
      )}\n`,
    );
  }
  return { ok, text };
}

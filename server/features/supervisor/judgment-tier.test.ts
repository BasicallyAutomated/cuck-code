/**
 * The supervisor's progress check reaches a model (overnight 2026-11-19: every check failed with "No model in the
 * chain can serve this call" while the badge said "on track"):
 *  - a tool-less Fast-tier call is the `fast` role, whose chain has a Fast model; on the coder chain it had none;
 *  - with no Fast model at all (an app that pins its models), the check asks again with no tier.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { catalogueOf, chainFor, DEFAULT_CHAINS, walkChain } from '@cuckcode/model-routing';
import { describe, expect, it } from 'vitest';
import { ParkedError } from '../accounts/billing.ts';
import { roleOf } from '../engine/model-port.ts';
import { modelJudgment } from './judgment.ts';

const fastCheck = {
  ledger: { kind: 'session', projectId: 'p', sessionId: 's' },
  tier: { tier: 'fast', reason: 'the supervisor checks progress on the Fast tier' },
  modelId: null,
  system: '',
  messages: [],
  tools: [],
  signal: new AbortController().signal,
} as unknown as ModelRequest;

const done: ModelEvent = {
  type: 'done',
  stopReason: 'end_turn',
  modelId: 'x',
  tier: 'standard',
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
  hops: [],
};

describe('the supervisor check', () => {
  it('a tool-less Fast call is the fast role, and its chain serves it (the coder chain does not)', () => {
    expect(roleOf(fastCheck)).toBe('fast');
    const catalogue = catalogueOf();
    const now = new Date().toISOString();
    const walk = (role: 'fast' | 'coder') =>
      walkChain(chainFor(DEFAULT_CHAINS, role)?.entries ?? [], catalogue, { tier: 'fast', now });
    expect(walk('fast')?.candidates[0]?.modelId).toBe('anthropic/claude-haiku-5-5');
    expect(walk('coder')).toBeNull();
    // A call with tools stays a coder call.
    expect(roleOf({ ...fastCheck, tools: [{ name: 'x', description: '', inputSchema: {} }] })).toBe('coder');
  });

  it('with no Fast model it asks again with no tier, and reads that answer', async () => {
    const asked: (string | null)[] = [];
    const port: ModelPort = {
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(request) {
        asked.push(request.tier?.tier ?? null);
        if (request.tier !== null) throw new ParkedError('no-capable-model', null, 'No model in the chain.');
        yield { type: 'text.delta', text: 'stuck: the same test fails' };
        yield done;
      },
    };
    const verdict = await modelJudgment(() => port).judge(
      { goal: 'g', trail: [], ledger: fastCheck.ledger, owner: { userId: 'u', orgId: 'o' } },
      new AbortController().signal,
    );
    expect(asked).toEqual(['fast', null]);
    expect(verdict).toEqual({ verdict: 'stuck', reason: 'the same test fails' });
  });

  it('any other failure is still a failure', async () => {
    const port: ModelPort = {
      // eslint-disable-next-line require-yield, @typescript-eslint/require-await -- a port that fails before its first event
      async *stream() {
        throw new Error('vendor down');
      },
    };
    await expect(
      modelJudgment(() => port).judge(
        { goal: 'g', trail: [], ledger: fastCheck.ledger, owner: { userId: 'u', orgId: 'o' } },
        new AbortController().signal,
      ),
    ).rejects.toThrow('vendor down');
  });
});

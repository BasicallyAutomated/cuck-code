/**
 * A chat model as a decision model (2026-12-21): Qwen3.5-9B answers a choice and a 0..100 confidence; "unsure",
 * a confidence under the threshold, or anything unreadable hands the review to the reviewer model (qwen4).
 * Negative control: with parseChatDecision accepting "unsure" as a choice, the "unsure falls back" cases fail.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  catalogueOf,
  chatDecisionBody,
  choiceProbability,
  DecisionError,
  decisionPortFor,
  decisionProviderOf,
  parseChatDecision,
  UNSURE_CHOICE,
  type DecisionFetch,
  type DecisionRequest,
} from '@cuckcode/model-routing';
import { modelReviewer, type ReviewRequest } from '../../../packages/agent-runtime/src/index.ts';
import { done, scriptedModel } from '../../../packages/agent-runtime/src/testing/index.ts';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';

const KEY = 'fleet-token-abc';
const REQUEST: DecisionRequest = {
  question: 'Run it?',
  context: 'pnpm test',
  choices: [
    { id: 'allow', description: 'Ordinary work' },
    { id: 'escalate', description: 'A concrete risk' },
  ],
};
const completion = (content: string) => ({
  model: 'qwen3.5-9b',
  choices: [{ index: 0, message: { role: 'assistant', content } }],
});
function standIn(body: unknown, status = 200) {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const fetch: DecisionFetch = (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> });
    return Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(body) });
  };
  return { fetch, calls };
}
const port = (fetch: DecisionFetch) =>
  decisionPortFor({ kind: 'chat', baseUrl: 'http://fleet:7400/llm/v1/', model: 'qwen3.5-9b', key: KEY }, fetch);

describe('the chat decision adapter', () => {
  it('posts one schema-constrained chat completion, the key only in the header', async () => {
    const server = standIn(completion('{"choice":"allow","confidence":92}'));
    const result = await port(server.fetch).decide(REQUEST);
    expect(result).toEqual({ choiceId: 'allow', confidence: 0.92, scores: { allow: 0.92 }, model: 'qwen3.5-9b' });
    const call = server.calls[0];
    expect(call?.url).toBe('http://fleet:7400/llm/v1/chat/completions');
    expect(call?.headers['authorization']).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(call?.body)).not.toContain(KEY);
    expect(call?.body['model']).toBe('qwen3.5-9b');
    expect(call?.body['temperature']).toBe(0);
    const schema = (call?.body['response_format'] as { json_schema: { schema: { properties: unknown } } }).json_schema
      .schema.properties;
    expect(schema).toEqual({
      choice: { type: 'string', enum: ['allow', 'escalate', UNSURE_CHOICE] },
      confidence: { type: 'integer', minimum: 0, maximum: 100 },
    });
  });

  it('reads an answer wrapped in a fence or a sentence', () => {
    const fenced = completion('Sure.\n```json\n{"choice":"escalate","confidence":71}\n```');
    expect(parseChatDecision(fenced, REQUEST)).toMatchObject({ choiceId: 'escalate', confidence: 0.71 });
  });

  it.each([
    ['unsure', '{"choice":"unsure","confidence":90}', 'not sure'],
    ['a choice not on the list', '{"choice":"maybe","confidence":90}', 'not on the list'],
    ['a confidence over 100', '{"choice":"allow","confidence":140}', 'usable confidence'],
    ['a negative confidence', '{"choice":"allow","confidence":-1}', 'usable confidence'],
    ['no confidence', '{"choice":"allow"}', 'usable confidence'],
    ['prose', 'I would allow it.', 'no answer'],
  ])('%s is a DecisionError, so the reviewer model answers', (_name, content, message) => {
    expect(() => parseChatDecision(completion(content), REQUEST)).toThrow(DecisionError);
    expect(() => parseChatDecision(completion(content), REQUEST)).toThrow(message);
  });

  it('a failed call never carries the body or the key', async () => {
    const server = standIn({ error: `bad token ${KEY}` }, 401);
    const error = await port(server.fetch)
      .decide(REQUEST)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DecisionError);
    expect((error as Error).message).toBe('the decision model answered 401');
  });

  it('refuses a request that lists "unsure" as a choice of its own', async () => {
    const server = standIn(completion('{"choice":"unsure","confidence":99}'));
    const request = { ...REQUEST, choices: [...REQUEST.choices, { id: UNSURE_CHOICE, description: 'x' }] };
    await expect(port(server.fetch).decide(request)).rejects.toThrow(DecisionError);
    expect(server.calls).toHaveLength(0);
  });

  it('property: every answer is a listed choice with confidence = stated / 100, or a DecisionError', () => {
    const choice = fc.oneof(fc.constantFrom('allow', 'escalate', UNSURE_CHOICE), fc.string());
    const confidence = fc.oneof(fc.integer({ min: -50, max: 200 }), fc.double(), fc.string(), fc.constant(null));
    fc.assert(
      fc.property(choice, confidence, (c, n) => {
        const content = JSON.stringify({ choice: c, confidence: n });
        let result;
        try {
          result = parseChatDecision(completion(content), REQUEST);
        } catch (error) {
          expect(error).toBeInstanceOf(DecisionError);
          return;
        }
        expect(['allow', 'escalate']).toContain(result.choiceId);
        expect(result.choiceId).toBe(c);
        expect(typeof n).toBe('number');
        expect(result.confidence).toBe((n as number) / 100);
        expect(result.confidence).toBeGreaterThanOrEqual(0);
        expect(result.confidence).toBeLessThanOrEqual(1);
      }),
    );
  });

  it('the body cuts long material like the wire does', () => {
    const body = chatDecisionBody({ ...REQUEST, context: 'x'.repeat(30_000) }, 'm');
    const user = (body['messages'] as { content: string }[])[1]?.content ?? '';
    expect(user.endsWith(' [cut]')).toBe(true);
    expect(user.length).toBeLessThan(25_000);
  });
});

/** llama.cpp's tokens for {"choice": "escalate", "confidence": 100} with the first value token at probability p. */
const logprobsFor = (first: string, rest: string, p: number) => ({
  content: [
    { token: '{"', logprob: -0.2 },
    { token: 'choice', logprob: 0 },
    { token: '":', logprob: 0 },
    { token: ' "', logprob: 0 },
    { token: first, logprob: Math.log(p) },
    { token: rest, logprob: 0 },
    { token: '", "confidence": 100}', logprob: 0 },
  ],
});
const withLogprobs = (content: string, logprobs: unknown) => ({
  model: 'qwen3.5-9b',
  choices: [{ index: 0, message: { role: 'assistant', content }, logprobs }],
});

describe("the measured confidence (the choice token's probability)", () => {
  it('caps a stated 100 at the probability of the choice it wrote', () => {
    const raw = withLogprobs('{"choice": "escalate", "confidence": 100}', logprobsFor('escal', 'ate', 0.62));
    expect(parseChatDecision(raw, REQUEST).confidence).toBeCloseTo(0.62, 10);
  });

  it('a stated confidence lower than the probability stands', () => {
    const raw = withLogprobs('{"choice": "escalate", "confidence": 55}', logprobsFor('escal', 'ate', 0.97));
    expect(parseChatDecision(raw, REQUEST).confidence).toBe(0.55);
  });

  it('a token that does not spell the choice measures nothing', () => {
    expect(choiceProbability(logprobsFor('allow', '', 0.9), 'escalate')).toBeNull();
    expect(choiceProbability({ content: 'x' }, 'allow')).toBeNull();
    expect(choiceProbability(undefined, 'allow')).toBeNull();
  });

  it('under 70 by its probability: qwen4 answers, though the 9B said 100', async () => {
    const server = standIn(withLogprobs('{"choice": "allow", "confidence": 100}', logprobsFor('allow', '', 0.6)));
    const fallback = scriptedModel([
      [{ type: 'text.delta', text: '{"verdict":"escalate","reason":"qwen4"}' }, done('end_turn')],
    ]);
    const reviewer = modelReviewer({ model: fallback, decision: { port: port(server.fetch), threshold: 0.7 } });
    expect(await reviewer.review(REVIEW, new AbortController().signal)).toEqual({
      verdict: 'escalate',
      reason: 'qwen4',
    });
    expect(server.calls[0]?.body['logprobs']).toBe(true);
  });

  it('property: the measured confidence is never above the stated one nor the token probability', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100 }), fc.double({ min: 0.001, max: 1, noNaN: true }), (stated, p) => {
        const raw = withLogprobs(
          `{"choice": "escalate", "confidence": ${String(stated)}}`,
          logprobsFor('escal', 'ate', p),
        );
        const { confidence } = parseChatDecision(raw, REQUEST);
        expect(confidence).toBeLessThanOrEqual(stated / 100 + 1e-12);
        expect(confidence).toBeLessThanOrEqual(p + 1e-12);
        expect(confidence).toBeGreaterThanOrEqual(0);
      }),
    );
  });
});

describe('Qwen3.5 9B in the catalogue', () => {
  it('is a decision model served by an OpenAI-compatible account (the fleet gateway)', () => {
    const entry = catalogueOf().get('openai/qwen3.5-9b');
    expect(entry?.capabilities).toEqual(['decision']);
    expect(entry?.vendor).toBe('openai-compatible');
    const provider = entry === undefined ? null : decisionProviderOf(entry, { baseUrl: 'http://g/llm/v1', key: KEY });
    expect(provider).toEqual({ kind: 'chat', baseUrl: 'http://g/llm/v1', model: 'qwen3.5-9b', key: KEY });
    expect(entry === undefined ? 'none' : decisionProviderOf(entry, { baseUrl: null, key: KEY })).toBeNull();
  });
});

const SESSION: AgentSession = {
  id: 's1',
  projectId: 'p1',
  profile: 'code',
  mode: 'auto',
  parentId: null,
  subagent: null,
  title: 't',
  status: 'running',
  ledger: { kind: 'session', projectId: 'p1', sessionId: 's1' },
  createdAt: 0,
  updatedAt: 0,
};
const REVIEW: ReviewRequest = {
  session: SESSION,
  task: 'run the tests',
  recent: [],
  action: { sessionId: 's1', tool: 'cmd.run', effect: 'execute', target: 'node build.mjs --prod', sessionRule: null },
  ledger: { kind: 'reviewerCheck', projectId: 'p1', sessionId: 's1', checkId: 'c1' },
};

describe('Auto reviewer: Qwen3.5 9B first, qwen4 when it is under 70 or unsure', () => {
  const reviewWith = async (content: string) => {
    const server = standIn(completion(content));
    const fallback = scriptedModel([
      [{ type: 'text.delta', text: '{"verdict":"escalate","reason":"qwen4"}' }, done('end_turn')],
    ]);
    const reviewer = modelReviewer({ model: fallback, decision: { port: port(server.fetch), threshold: 0.7 } });
    const verdict = await reviewer.review(REVIEW, new AbortController().signal);
    return { verdict, fellBack: fallback.requests.length > 0 };
  };

  it('70 or more: the 9B verdict stands and qwen4 is never asked', async () => {
    const { verdict, fellBack } = await reviewWith('{"choice":"allow","confidence":70}');
    expect(verdict).toEqual({ verdict: 'allow', confidence: 0.7 });
    expect(fellBack).toBe(false);
  });

  it.each([
    ['69', '{"choice":"allow","confidence":69}'],
    ['unsure', '{"choice":"unsure","confidence":95}'],
    ['unreadable', 'allow, probably'],
  ])('%s: qwen4 answers', async (_name, content) => {
    const { verdict, fellBack } = await reviewWith(content);
    expect(fellBack).toBe(true);
    expect(verdict).toEqual({ verdict: 'escalate', reason: 'qwen4' });
  });
});

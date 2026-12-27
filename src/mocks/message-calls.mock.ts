/**
 * A reply's AI calls (src/api/contract/message-calls.ts) for the mock backend: a reply the router placed on a model
 * other than the one the person picked (the picked one was rate-limited), with two coder steps, an Auto reviewer
 * check and a fallback; and a reply with no recorded calls (`empty`).
 */
import type { MessageCall, MessageCalls } from '../api/contract/index.ts';

const AT = '2026-11-25T10:00:00.000Z';
const at = (seconds: number): string => new Date(Date.parse(AT) + seconds * 1_000).toISOString();

const call = (overrides: Partial<MessageCall> & Pick<MessageCall, 'id' | 'role'>): MessageCall => ({
  at: AT,
  subagentId: null,
  engine: null,
  modelId: 'fireworks/glm-5p3',
  modelName: 'GLM 5.3',
  accountLabel: 'Fireworks (team)',
  outcome: 'ok',
  reason: null,
  hops: [],
  inputTokens: 1_200,
  outputTokens: 180,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0.0021,
  costGap: null,
  latencyMs: 1_400,
  attribution: 'exact',
  ...overrides,
});

export const SAMPLE_MESSAGE_CALLS: MessageCalls = {
  messageId: 'mock-reply',
  calls: [
    call({
      id: 'call-router',
      role: 'router',
      at: at(0),
      modelId: 'fireworks/glm-5p3-flash',
      modelName: 'GLM 5.3 Flash',
      inputTokens: 900,
      outputTokens: 12,
      costUsd: 0.0002,
      latencyMs: 420,
    }),
    call({
      id: 'call-coder-1',
      role: 'coder',
      at: at(2),
      outcome: 'fellBack',
      reason: 'Qwen3.8 27B: rate-limit',
      hops: [
        {
          modelId: 'openai/qwen3.8-27b',
          modelName: 'Qwen3.8 27B',
          trigger: 'rate-limit',
          detail: 'rate-limit',
          at: at(2),
        },
        { modelId: 'fireworks/glm-5p3', modelName: 'GLM 5.3', trigger: null, detail: null, at: at(4) },
      ],
      inputTokens: 18_400,
      outputTokens: 640,
      cacheReadTokens: 12_000,
      costUsd: 0.0148,
      latencyMs: 6_100,
    }),
    call({
      id: 'call-reviewer',
      role: 'reviewer',
      at: at(9),
      modelId: 'openai/qwen3.8-27b-utility',
      modelName: 'Qwen3.8 27B utility (local, own slot)',
      accountLabel: 'Local models',
      inputTokens: 2_300,
      outputTokens: 40,
      costUsd: null,
      costGap: 'no price for openai/qwen3.8-27b-utility',
      latencyMs: 2_200,
    }),
    call({
      id: 'call-coder-2',
      role: 'coder',
      at: at(12),
      inputTokens: 21_000,
      outputTokens: 420,
      cacheReadTokens: 18_000,
      costUsd: 0.0119,
      latencyMs: 4_800,
    }),
  ],
  generatedModelId: 'fireworks/glm-5p3',
  generatedModelName: 'GLM 5.3',
  askedModelId: 'openai/qwen3.8-27b',
  askedModelName: 'Qwen3.8 27B',
  mismatch: { reason: 'Qwen3.8 27B: rate-limit' },
  approximate: false,
  running: false,
  costUsd: 0.029,
  unpricedCalls: 1,
};

export const NO_MESSAGE_CALLS: MessageCalls = {
  messageId: 'mock-reply',
  calls: [],
  generatedModelId: null,
  generatedModelName: null,
  askedModelId: null,
  askedModelName: null,
  mismatch: null,
  approximate: false,
  running: false,
  costUsd: null,
  unpricedCalls: 0,
};

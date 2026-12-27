import { describe, expect, it } from 'vitest';
import { ownServer, priceCall } from '../../../server/features/knowledge-bases/rerank/spend.ts';

describe('a call to the person’s own server costs nothing', () => {
  it('prices buildbox’s gateway at $0 even under Fireworks’ model name', () => {
    const r = priceCall({
      vendor: '10.20.12.141',
      model: 'accounts/fireworks/models/qwen3-embedding-8b',
      inputTokens: 1_000,
      chars: 4_000,
      outcome: 'ok',
    });
    expect(r).toMatchObject({ modelId: 'openai/qwen3-embedding-8b', costUsd: 0, costGap: null, inputTokens: 1_000 });
  });
  it('control: Fireworks itself is priced', () => {
    const r = priceCall({
      vendor: 'fireworks',
      model: 'accounts/fireworks/models/qwen3-embedding-8b',
      inputTokens: 1_000_000,
      chars: 0,
      outcome: 'ok',
    });
    expect(r.costUsd).toBeGreaterThan(0);
  });
  it('knows its own hosts', () => {
    for (const h of ['local', 'localhost', '127.0.0.1', '10.1.2.3', '172.20.0.1', '10.20.12.141', '100.64.0.9'])
      expect(ownServer(h), h).toBe(true);
    for (const h of ['fireworks', '8.8.8.8', '172.32.0.1', 'api.openai.com']) expect(ownServer(h), h).toBe(false);
  });
});

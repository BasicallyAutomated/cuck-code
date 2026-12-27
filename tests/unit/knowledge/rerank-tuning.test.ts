import { afterEach, describe, expect, it } from 'vitest';
import { rerankCandidates, rerankDeadlineMs } from '../../../server/features/knowledge-bases/rerank/tuning.ts';

afterEach(() => {
  delete process.env['KNOWLEDGE_RERANK_CANDIDATES'];
  delete process.env['KNOWLEDGE_RERANK_DEADLINE_MS'];
});

describe('reranker tuning from the environment', () => {
  it('uses the defaults when unset', () => {
    expect(rerankCandidates(50)).toBe(50);
    expect(rerankDeadlineMs(2500)).toBe(2500);
  });
  it('reads the settings and keeps them in bounds', () => {
    process.env['KNOWLEDGE_RERANK_CANDIDATES'] = '32';
    process.env['KNOWLEDGE_RERANK_DEADLINE_MS'] = '6000';
    expect(rerankCandidates(50)).toBe(32);
    expect(rerankDeadlineMs(2500)).toBe(6000);
    process.env['KNOWLEDGE_RERANK_CANDIDATES'] = '999';
    process.env['KNOWLEDGE_RERANK_DEADLINE_MS'] = '1';
    expect(rerankCandidates(50)).toBe(150);
    expect(rerankDeadlineMs(2500)).toBe(500);
  });
  it('ignores a value that is not a whole number', () => {
    process.env['KNOWLEDGE_RERANK_CANDIDATES'] = 'lots';
    expect(rerankCandidates(50)).toBe(50);
  });
});

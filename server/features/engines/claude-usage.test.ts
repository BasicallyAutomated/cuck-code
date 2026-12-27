/**
 * The Claude Code engine's token counts (the Sample site review 2026-11-25, plan items 15–16: the engine's turn was
 * recorded at 18 input tokens against 4,102 output). The CLI's `result` line counts the fresh input in
 * `input_tokens` and what came from the prompt cache apart (`cache_read_input_tokens`, `cache_creation_input_tokens`).
 * Parsed with the real parser and written through the engine's real ledger sink (local mode, SQLite):
 *
 *  - the row's input is every token the turn read (18 + 40,210 + 5,321), its cached parts kept beside it, and its
 *    latency the CLI's `duration_ms`;
 *  - control: the same line with the cache counts left out records the 18 the review saw.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EngineEvent } from '@cuckcode/agent-runtime';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { ledgerDb } from '../ledger/repo.ts';
import { ClaudeStreamParser } from './claude-stream.ts';
import { ledgerCosts } from './ledger.ts';

/** A result line as Claude Code prints it at the end of a turn (`--output-format stream-json`), trimmed. */
const resultOf = (usage: Record<string, number>, totalCostUsd: number) =>
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    duration_ms: 650_400,
    duration_api_ms: 61_200,
    num_turns: 14,
    result: 'done',
    session_id: 'engine-session-1',
    total_cost_usd: totalCostUsd,
    usage,
  });

const CACHED = {
  input_tokens: 18,
  cache_creation_input_tokens: 5_321,
  cache_read_input_tokens: 40_210,
  output_tokens: 4_102,
};

describe('the Claude Code engine’s usage on the ledger', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => t.close());

  const costOf = (parser: ClaudeStreamParser, line: string) => {
    const events: EngineEvent[] = parser.parse(line);
    const cost = events.find((event) => event.type === 'cost');
    if (cost?.type !== 'cost') throw new Error('no cost event');
    return cost;
  };

  const record = async (line: string, projectId: string) => {
    const cost = costOf(new ClaudeStreamParser((text) => text), line);
    const sink = ledgerCosts(t.handle.db, {
      orgId: LOCAL_ORG_ID,
      userId: LOCAL_USER_ID,
      projectId,
      accountLabel: 'Claude subscription',
      context: { kind: 'project', projectId },
      now: () => t.now(),
    });
    await sink.record({
      engine: 'claude-code',
      accountId: null,
      modelId: cost.modelId,
      costUsd: cost.costUsd,
      inputTokens: cost.inputTokens ?? 0,
      outputTokens: cost.outputTokens ?? 0,
      cacheReadTokens: cost.cacheReadTokens ?? 0,
      cacheWriteTokens: cost.cacheWriteTokens ?? 0,
      latencyMs: cost.durationMs ?? null,
      billed: false,
    });
    return ledgerDb(t.handle.db)
      .selectFrom('ai_ledger')
      .select(['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'latency_ms', 'error_code'])
      .where('project_id', '=', projectId)
      .executeTakeFirstOrThrow();
  };

  it('parses the cache counts and the duration the CLI reports', () => {
    expect(costOf(new ClaudeStreamParser((text) => text), resultOf(CACHED, 0.0091))).toMatchObject({
      costUsd: 0.0091,
      inputTokens: 18,
      outputTokens: 4_102,
      cacheReadTokens: 40_210,
      cacheWriteTokens: 5_321,
      durationMs: 650_400,
    });
  });

  it('the row holds every input token the turn read, its cached parts and its latency', async () => {
    expect(await record(resultOf(CACHED, 0.0091), 'project-cached')).toEqual({
      input_tokens: 18 + 40_210 + 5_321,
      output_tokens: 4_102,
      cache_read_tokens: 40_210,
      cache_write_tokens: 5_321,
      latency_ms: 650_400,
      error_code: null,
    });
  });

  it('control: without the cache counts the row holds the 18 the review saw', async () => {
    const bare = { input_tokens: 18, output_tokens: 4_102 };
    expect(await record(resultOf(bare, 0.0091), 'project-bare')).toMatchObject({
      input_tokens: 18,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
    });
  });
});

/**
 * A resumed Claude Code run's cost is that run's own, not the session's restored total (2026-11-30:
 * the restored total reached the ledger as one turn's cost, more than once). The lines here are the pinned binary's (2.1.318), recorded against a stand-in Messages
 * API: a session's first run cost $0.01; resumed, its first result said `total_cost_usd` 0.02 and
 * `model_usage_since_last_result` 0.01; a resume after a SIGKILL (which saves nothing) restored the older 0.02.
 *
 * Negative control: the parser as it was (cumulative minus what this process reported, from 0) records the resumed
 * turn at 0.02 and the no-model-turn result at the whole restored total; the "as it was" cases below show it.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { EngineEvent } from '@cuckcode/agent-runtime';
import { costStateTotal, projectFolderName, restoredCostOf } from './claude-restore.ts';
import { ClaudeStreamParser } from './claude-stream.ts';

const SESSION = 'e228812b-79d8-402a-9a8d-e53b89565ff5';
const MODEL = 'claude-opus-4-5';

/** A `result` as 2.1.318 prints it (its cost fields as recorded; the rest trimmed). */
const resultOf = (
  total: number,
  since: number | null,
  usage = { input_tokens: 1000, output_tokens: 200 },
  extra: Record<string, unknown> = {},
): string =>
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    num_turns: usage.input_tokens === 0 ? 0 : 1,
    result: usage.input_tokens === 0 ? '' : 'stand-in answer',
    session_id: SESSION,
    duration_ms: 73,
    total_cost_usd: total,
    usage: { ...usage, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    modelUsage: { [MODEL]: { inputTokens: 2000, outputTokens: 400, costUSD: total } },
    ...(since === null
      ? {}
      : {
          result_index: 0,
          model_usage_since_last_result:
            since === 0 ? {} : { [MODEL]: { inputTokens: 1000, outputTokens: 200, costUSD: since } },
        }),
    ...extra,
  });

/** The `cost-state` line 2.1.318 appended to the transcript at the end of the run (recorded as it is). */
const costState = (total: number, sessionId = SESSION, change: Record<string, unknown> = {}): string =>
  JSON.stringify({
    type: 'cost-state',
    sessionId,
    totalCostUSD: total,
    totalAPIDuration: 37,
    totalAPIDurationWithoutRetries: 34,
    totalToolDuration: 0,
    totalLinesAdded: 0,
    totalLinesRemoved: 0,
    totalDuration: 408,
    startTime: 1796006142751,
    modelUsage: {
      [MODEL]: {
        inputTokens: 2000,
        outputTokens: 400,
        thinkingTokens: 0,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
        cacheCreationEphemeral5mInputTokens: 0,
        cacheCreationEphemeral1hInputTokens: 0,
        webSearchRequests: 0,
        costUSD: total,
      },
    },
    hasUnknownModelCost: false,
    ...change,
  });

const costsOf = (parser: ClaudeStreamParser, lines: readonly string[]): (number | null)[] =>
  lines.flatMap((line) =>
    parser.parse(line).flatMap((event: EngineEvent) => (event.type === 'cost' ? [event.costUsd] : [])),
  );
const near = (values: readonly (number | null)[]) => values.map((value) => (value === null ? null : +value.toFixed(6)));
const parser = (restored: number | null = 0) => new ClaudeStreamParser((text) => text, restored);

describe('a resumed Claude Code run’s cost', () => {
  it('is what the CLI states it counted since its last result, whatever it restored', () => {
    // Fresh, then resumed from 0.01 (first result 0.02), then a result of no model turn, then a resume after a kill.
    expect(near(costsOf(parser(), [resultOf(0.01, 0.01)]))).toEqual([0.01]);
    expect(near(costsOf(parser(0.01), [resultOf(0.02, 0.01)]))).toEqual([0.01]);
    expect(near(costsOf(parser(null), [resultOf(0.03, 0, { input_tokens: 0, output_tokens: 0 })]))).toEqual([0]);
    expect(near(costsOf(parser(null), [resultOf(0.03, 0.01)]))).toEqual([0.01]);
    // Two turns in one resumed process.
    expect(near(costsOf(parser(0.03), [resultOf(0.04, 0.01), resultOf(0.05, 0.01)]))).toEqual([0.01, 0.01]);
  });

  it('as it was: counted from 0 in each process, the restored total lands on the first result', () => {
    const asItWas = () => new ClaudeStreamParser((text) => text);
    // The same lines without what the CLI states (the old parser read only `total_cost_usd`).
    expect(near(costsOf(asItWas(), [resultOf(0.02, null)]))).toEqual([0.02]);
    expect(near(costsOf(asItWas(), [resultOf(212.5, null, { input_tokens: 0, output_tokens: 0 })]))).toEqual([212.5]);
  });

  it('without the CLI saying (an older CLI): the growth over the total it restored', () => {
    expect(near(costsOf(parser(0.02), [resultOf(0.03, null), resultOf(0.04, null)]))).toEqual([0.01, 0.01]);
    // A result of no main-loop tokens can still cost (subagent, classifier and title calls are not in `usage`).
    expect(near(costsOf(parser(6.18), [resultOf(6.62, null, { input_tokens: 0, output_tokens: 0 })]))).toEqual([0.44]);
    // A /clear (the total went down) counts from zero.
    expect(near(costsOf(parser(5), [resultOf(0.25, null)]))).toEqual([0.25]);
  });

  it('without the CLI saying and the restored total unknown: a first result of no tokens is free, else unreported', () => {
    expect(
      near(
        costsOf(parser(null), [resultOf(212.5, null, { input_tokens: 0, output_tokens: 0 }), resultOf(226.79, null)]),
      ),
    ).toEqual([0, 14.29]);
    expect(near(costsOf(parser(null), [resultOf(226.79, null), resultOf(228.02, null)]))).toEqual([null, 1.23]);
  });

  it('a notice’s result that is not reported passes what it counted to the next cost', () => {
    const p = parser(1);
    p.parse(JSON.stringify({ type: 'system', subtype: 'task_notification', task_id: 'b1', status: 'completed' }));
    const notice = resultOf(1.05, 0.05, { input_tokens: 0, output_tokens: 0 });
    expect(costsOf(p, [notice])).toEqual([]);
    expect(near(costsOf(p, [resultOf(1.15, 0.1)]))).toEqual([0.15]);
  });
});

describe('the total Claude Code restores', () => {
  const dirs: string[] = [];
  afterAll(async () => {
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });
  const folders = async (cwdName = 'work') => {
    const base = await mkdtemp(join(tmpdir(), 'claude-restore-'));
    dirs.push(base);
    const cwd = join(base, cwdName);
    await mkdir(cwd, { recursive: true });
    const config = join(base, 'config');
    const projects = join(config, 'projects', projectFolderName(cwd));
    return { cwd, config, projects };
  };
  const transcript = async (dir: string, lines: readonly string[], id = SESSION) => {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${id}.jsonl`), `${lines.join('\n')}\n`);
  };
  const message = (n: number) =>
    JSON.stringify({ type: 'user', sessionId: SESSION, uuid: `u${String(n)}`, message: { content: `m${String(n)}` } });

  it('is the last valid cost-state of the session in its transcript', async () => {
    const f = await folders();
    await transcript(f.projects, [
      message(1),
      costState(0.01),
      message(2),
      costState(0.02),
      costState(9, 'another-session'),
      costState(-1),
      costState(2e9),
      costState(5, SESSION, { totalDuration: 'long' }),
      costState(6, SESSION, { modelUsage: { 'bad\u0007name': { costUSD: 6 } } }),
      '{"type":"cost-state", torn',
      message(3),
    ]);
    expect(await restoredCostOf(f.config, f.cwd, SESSION)).toBe(0.02);
    expect(costStateTotal(costState(0.02), SESSION)).toBe(0.02);
  });

  it('is 0 for a transcript with none, and unknown when there is no transcript', async () => {
    const f = await folders();
    await transcript(f.projects, [message(1), message(2)]);
    expect(await restoredCostOf(f.config, f.cwd, SESSION)).toBe(0);
    expect(await restoredCostOf(f.config, f.cwd, 'f0000000-0000-4000-8000-000000000000')).toBeNull();
    expect(await restoredCostOf(f.config, f.cwd, '../escape')).toBeNull();
  });

  it('is found in a large transcript, and under a long working folder’s cut, hashed name', async () => {
    const f = await folders();
    const filler = JSON.stringify({ type: 'assistant', sessionId: SESSION, message: { content: 'x'.repeat(3 << 20) } });
    await transcript(f.projects, [message(1), costState(4.5), filler, message(2)]);
    expect(await restoredCostOf(f.config, f.cwd, SESSION)).toBe(4.5);

    const long = await folders('a'.repeat(240));
    const name = projectFolderName(long.cwd);
    expect(name.length).toBeGreaterThan(200);
    await transcript(join(long.config, 'projects', `${name.slice(0, 200)}-1x2y3z`), [costState(7.25)]);
    expect(await restoredCostOf(long.config, long.cwd, SESSION)).toBe(7.25);
  });
});

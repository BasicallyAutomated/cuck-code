/**
 * The supervisor's output cap (the Sample site review 2026-11-25, plan items 15–16: all six answered supervisor calls
 * returned exactly 200 output tokens). Through the server's own judgment and the real billed model port, with only
 * the billing stream stood in: a Fast-tier model that reasons ~900 tokens before its one-line verdict, and stops at
 * the cap the request carries, as a vendor does.
 *
 *  - the shipped cap: the request carries SUPERVISOR_MAX_OUTPUT_TOKENS, and the verdict arrives (`drifting`);
 *  - control, the old cap of 200: the answer stops inside the reasoning, and the judgment says it was cut off
 *    (before this it read "unreadable", and counted as on track).
 */
import type { BilledEvent, BilledRequest } from '../accounts/billing.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { billedModelPort } from '../engine/model-port.ts';
import { serverJudgment, SUPERVISOR_MAX_OUTPUT_TOKENS } from './judgment.ts';

/** Tokens the stand-in model reasons before it answers (the review's models reasoned past 200). */
const REASONING_TOKENS = 900;

function reasoningModel(seen: number[]) {
  return async function* stream(_billing: unknown, request: BilledRequest): AsyncGenerator<BilledEvent> {
    seen.push(request.maxOutputTokens);
    await Promise.resolve();
    const budget = request.maxOutputTokens;
    yield { type: 'thinking', text: 'the trail renames variables; the goal is a rounding fix… '.repeat(10) };
    if (budget < REASONING_TOKENS + 20) {
      yield { type: 'usage', inputTokens: 300, outputTokens: budget };
      yield { type: 'done', reason: 'length' };
      return;
    }
    yield { type: 'text', text: 'drifting: it keeps renaming variables instead of fixing the bug' };
    yield { type: 'usage', inputTokens: 300, outputTokens: REASONING_TOKENS + 20 };
    yield { type: 'done', reason: 'stop' };
  };
}

describe('the supervisor’s judgment is not cut off by its output cap', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => {
    await t.close();
  });

  const judge = (seen: number[], cap?: number) => {
    const port = serverJudgment(
      t.built.services,
      (options) => billedModelPort({ ...options, stream: reasoningModel(seen), governance: null }),
      ...(cap === undefined ? [] : [cap]),
    );
    return port.judge(
      {
        goal: 'Fix the rounding bug',
        trail: ['rename a → b: ok', 'rename b → c: ok'],
        ledger: { kind: 'project', projectId: 'project-1' },
        owner: { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID },
      },
      new AbortController().signal,
    );
  };

  it('the shipped cap leaves room to reason, and the verdict arrives', async () => {
    const seen: number[] = [];
    expect(SUPERVISOR_MAX_OUTPUT_TOKENS).toBeGreaterThan(REASONING_TOKENS);
    const judgment = await judge(seen);
    expect(seen).toEqual([SUPERVISOR_MAX_OUTPUT_TOKENS]);
    expect(judgment).toEqual({
      verdict: 'drifting',
      reason: 'it keeps renaming variables instead of fixing the bug',
    });
  });

  it('control: at the old 200 the answer is cut off, and the judgment says so', async () => {
    const seen: number[] = [];
    const judgment = await judge(seen, 200);
    expect(seen).toEqual([200]);
    expect(judgment).toEqual({ verdict: 'on_track', reason: 'the judgment was cut off at its output limit' });
  });
});

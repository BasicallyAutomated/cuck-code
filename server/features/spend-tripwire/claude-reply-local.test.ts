/**
 * A long Claude Code reply on an API key, against the spend tripwire (spend tripwire research 2026-12-02 § 4.5, test
 * 4): a long reply, about $16 at API prices over about two hours. Booked per message as it lands, its ledger rows
 * spread over the run, the minute checks never trip the $15-in-15-minutes rule, and the totals stay exact. Negative control: booked as one lump at its end (an older CLI with no usage on its
 * lines), the same reply trips the wire the minute it ends.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { ClaudeStreamParser } from '../engines/claude-stream.ts';
import { LONG_REPLY_USD, longReply } from '../engines/claude-steps.test-support.ts';
import { ledgerCosts } from '../engines/ledger.ts';
import { LOCAL_MODULES } from '../index.ts';
import { checkAll } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const MINUTE = 60_000;

describe('a long Claude Code reply on an API key, against the spend tripwire', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-tripwire-claude-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const created = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Reply', source: { kind: 'empty' } },
    });
    projectId = created.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await sql`delete from ai_ledger`.execute(t.handle.db);
    await sql`delete from spend_tripwire_trips`.execute(t.handle.db);
    t.advance(3 * 60 * MINUTE);
  });

  /**
   * Plays the reply through the parser into the engine's ledger sink as the relay does, one message a minute (about
   * two hours), with the wire's minute check after each: how many checks tripped.
   */
  const play = async (lines: readonly string[], starts: readonly number[]): Promise<number> => {
    const parser = new ClaudeStreamParser((text) => text);
    const sink = ledgerCosts(t.handle.db, {
      orgId: LOCAL_ORG_ID,
      userId: LOCAL_USER_ID,
      projectId,
      accountLabel: 'HomeLab API key',
      context: { kind: 'session', projectId, sessionId: randomUUID() },
      now: () => t.now(),
    });
    const base = { engine: 'claude-code' as const, accountId: null, billed: true };
    let trips = 0;
    for (const [index, text] of lines.entries()) {
      if (starts.includes(index)) {
        trips += (await checkAll(t.built.services)).filter((result) => result.tripped).length;
        t.advance(MINUTE);
      }
      for (const event of parser.parse(text)) {
        if (event.type === 'cost.step') await sink.step?.({ ...base, ...event });
        if (event.type === 'cost')
          await sink.record({
            ...base,
            modelId: event.modelId,
            costUsd: event.costUsd,
            inputTokens: event.inputTokens ?? 0,
            outputTokens: event.outputTokens ?? 0,
            cacheReadTokens: event.cacheReadTokens ?? 0,
            cacheWriteTokens: event.cacheWriteTokens ?? 0,
            ...(event.bookedUsd === undefined ? {} : { bookedUsd: event.bookedUsd }),
          });
      }
    }
    return trips + (await checkAll(t.built.services)).filter((result) => result.tripped).length;
  };
  const rows = () =>
    sql<{
      booking: string | null;
      rows: number;
      usd: number | string;
      tokens: number | string;
    }>`select booking, count(*) as rows,
        sum(cost_usd) as usd, sum(input_tokens) as tokens from ai_ledger group by booking order by booking`
      .execute(t.handle.db)
      .then((result) => result.rows);

  it('booked per message: the rows spread over the run, nothing trips, the totals are exact', async () => {
    const reply = longReply();
    expect(await play(reply.lines, reply.starts)).toBe(0);
    const booked = await rows();
    expect(booked.map((row) => [row.booking, row.rows])).toEqual([
      ['settle', 1],
      ['step', 120],
    ]);
    // The steps price to the CLI's own figure, so the settle is about nothing; the total is exactly what it states.
    expect(booked.reduce((sum, row) => sum + Number(row.usd), 0)).toBeCloseTo(LONG_REPLY_USD, 6);
    expect(Math.abs(Number(booked[0]?.usd))).toBeLessThan(0.001);
    expect(Number(booked[1]?.tokens)).toBe(242 + 63_311_647 + 183_795);
  });

  it('control: booked as one lump at its end, the same reply trips the wire', async () => {
    const reply = longReply({ usage: false });
    expect(await play(reply.lines, reply.starts)).toBe(1);
    expect((await rows()).map((row) => [row.booking, row.rows])).toEqual([[null, 1]]);
  });
});

/**
 * verify-claude-resume-cost: across one Claude Code session's runs (one `claude` process per turn, each later one
 * `--resume`d), every ledger row is its turn's own cost. Through the REAL path (`startEngineRun`, the adapter, the
 * parser, the relay and the engine's ledger sink on SQLite) with the stand-in binary, which keeps its cost as 2.1.318
 * does (measured 2026-11-30): a session running total that a resumed process continues from its transcript's last
 * `cost-state`, saved at a graceful end and never when the process is killed.
 *
 * Found 2026-11-30: each resumed run's first result was recorded with the session's restored total.
 * Negative control: with the parser as it was, the four turns below are
 * recorded at 0.25, 0.50, 0.75 and 0.75 (the fourth restores the total saved before the kill), and the check fails.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projectFolderName } from './claude-restore.ts';
import { ensureAccountFolders } from './sign-in.ts';
import { drive } from './testing/drive.ts';
import { makeWorld, type World } from './testing/world.ts';

describe('verify-claude-resume-cost', () => {
  let w: World;
  beforeAll(async () => {
    w = await makeWorld();
  }, 120_000);
  afterAll(async () => w.close());

  const costsSince = async (before: number): Promise<number[]> =>
    (
      await sql<{ readonly cost_usd: string | null }>`select cost_usd from ai_ledger
          where project_id = ${w.projects.p1} and feature = 'engine.claude-code' order by created_at, id`.execute(
        w.t.handle.db,
      )
    ).rows
      .slice(before)
      .map((row) => Number(row.cost_usd));
  const rowCount = async (): Promise<number> => (await costsSince(0)).length;

  /** The session totals the stand-in saved in its transcript (a repeat of the same total once). */
  const savedTotals = async (config: string, root: string, id: string): Promise<number[]> => {
    const file = join(config, 'projects', projectFolderName(await realpath(root)), `${id}.jsonl`);
    const totals = readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line.includes('"cost-state"'))
      .map((line) => (JSON.parse(line) as { readonly totalCostUSD: number }).totalCostUSD);
    return totals.filter((total, at) => at === 0 || total !== totals[at - 1]);
  };

  /** Four turns of one session: new, resumed, resumed and killed, resumed again (from the total before the kill). */
  const fourTurns = async (): Promise<{ readonly costs: number[]; readonly saved: number[] }> => {
    const before = await rowCount();
    const first = await drive(w, 'claude-code', w.projects.p1, ['one']);
    const id = first.summary?.engineSessionId ?? null;
    if (id === null) throw new Error(`the first run did not start: ${String(first.error)}`);
    const again = { resumeId: id, root: first.root };
    await drive(w, 'claude-code', w.projects.p1, ['two'], again);
    await drive(w, 'claude-code', w.projects.p1, ['three'], { ...again, kill: true });
    await drive(w, 'claude-code', w.projects.p1, ['four'], again);
    const config = (await ensureAccountFolders(w.accountsRoot, w.actor.orgId, w.x.id)).config;
    return { costs: await costsSince(before), saved: await savedTotals(config, first.root, id) };
  };

  it('each row is its turn’s own cost: the CLI states what it counted since its last result', async () => {
    const { costs, saved } = await fourTurns();
    // The CLI did restore: the session's total grew 0.25 a turn, and the killed run saved nothing.
    expect(saved).toEqual([0.25, 0.5, 0.75]);
    expect(costs).toEqual([0.25, 0.25, 0.25, 0.25]);
  }, 120_000);

  it('the same from the total it restored, on a CLI that does not state it (the transcript read before it starts)', async () => {
    const config = (await ensureAccountFolders(w.accountsRoot, w.actor.orgId, w.x.id)).config;
    const older = join(config, 'no-since-last');
    writeFileSync(older, '');
    try {
      const { costs, saved } = await fourTurns();
      expect(saved).toEqual([0.25, 0.5, 0.75]);
      expect(costs).toEqual([0.25, 0.25, 0.25, 0.25]);
    } finally {
      if (existsSync(older)) rmSync(older);
    }
  }, 120_000);
});

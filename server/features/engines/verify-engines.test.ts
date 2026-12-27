/**
 * verify-engines (A4e.4 Claude Code, A4e.9 OpenCode): the proof that an outside engine's session is relayed both ways,
 * that its permission prompts land in the same cards (through Claude Code's permission-prompt hook, and OpenCode's
 * `ask` permissions), and that the cost it reports goes on the ledger marked as REPORTED by that engine. It runs the
 * REAL server, tenancy and database with scripted stand-in binaries and no vendor key (./testing).
 *
 * Every check returns its failures and runs twice: on the real code (none) and under a MUTANT injected through a
 * seam (some). A check no mutant can fail proves nothing. Both dialects (L.9): the old hosted build on the old hosted database, and local mode
 * on SQLite, where the costs land on the local ledger.
 */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ExternalEngineKind } from '@cuckcode/agent-runtime';

import { insertLedgerRow } from '../ledger/repo.ts';
import { probeVersion } from './claude-code.ts';
import { drive, type Seams } from './testing/drive.ts';
import { makeWorld, type World } from './testing/world.ts';

const describeError = (error: unknown): string => (error instanceof Error ? error.message : JSON.stringify(error));

type Check = (seams?: Seams) => Promise<string[]>;

/** A spawn that changes what the engine gets: the mutants' one tool. */
const spawnWith =
  (change: (args: string[], options: SpawnOptions) => [string[], SpawnOptions]) =>
  (command: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
    const [nextArgs, nextOptions] = change([...args], options);
    return spawn(command, nextArgs, nextOptions);
  };

describe(`verify-engines`, () => {
  verifyEngines();
});

function verifyEngines(): void {
  let w: World;
  beforeAll(async () => {
    w = await makeWorld();
  }, 120_000);
  afterAll(async () => w.close());

  const projectFor = (engine: ExternalEngineKind): string => (engine === 'claude-code' ? w.projects.p1 : w.projects.p4);

  // ── messages relay both ways ──────────────────────────────────────────────────────────────────────────────────
  const checkRelay =
    (engine: ExternalEngineKind): Check =>
    async (seams) => {
      const failures: string[] = [];
      const run = await drive(
        w,
        engine,
        projectFor(engine),
        ['hello there', 'and again'],
        seams === undefined ? {} : { seams },
      );
      if (run.error !== null) failures.push(`the run did not start: ${describeError(run.error)}`);
      if (!run.texts.includes('echo: hello there')) failures.push('the first message did not come back');
      if (!run.texts.includes('echo: and again')) failures.push('the second message did not come back');
      if (run.summary?.engineSessionId == null) failures.push('no engine session id reached the session');
      if (run.summary?.state === 'failed') failures.push(`the run failed: ${run.summary.error ?? ''}`);
      return failures;
    };

  // ── a permission prompt lands in the cards, through the hook, and its answer reaches the engine ───────────────
  const checkCards =
    (engine: ExternalEngineKind): Check =>
    async (seams) => {
      const failures: string[] = [];
      const extra = seams === undefined ? {} : { seams };
      const allowed = await drive(w, engine, projectFor(engine), ['PERMISSION'], { decide: 'allow_once', ...extra });
      const pending = allowed.cards.find((card) => card.status === 'pending');
      if (pending === undefined) failures.push('no permission card was drawn');
      else {
        if (pending.target !== 'rm -rf build') failures.push(`the card names "${pending.target}", not the command`);
        if (pending.action !== 'execute') failures.push(`the card is a ${pending.action} card, not execute`);
        if (pending.tool.toLowerCase() !== 'bash') failures.push(`the card names tool ${pending.tool}`);
      }
      if (!allowed.cards.some((card) => card.status === 'allowed' && card.decision === 'allow_once'))
        failures.push('the card was never settled as allowed');
      if (!allowed.tools.some((tool) => tool.ok === true)) failures.push('the allowed action did not run');
      const denied = await drive(w, engine, projectFor(engine), ['PERMISSION'], { decide: 'deny', ...extra });
      if (!denied.cards.some((card) => card.status === 'denied'))
        failures.push('a denied card was not settled as denied');
      if (denied.tools.some((tool) => tool.ok === true)) failures.push('the denied action ran anyway');
      return failures;
    };

  // ── the cost it reports goes on the ledger, marked reported ───────────────────────────────────────────────────
  interface Row {
    readonly reported_by: string | null;
    readonly billed: boolean;
    readonly cost_usd: string | null;
    readonly account_id: string | null;
    readonly feature: string | null;
    readonly input_tokens: number;
    readonly output_tokens: number;
    readonly session_id: string | null;
  }
  const checkCost =
    (engine: ExternalEngineKind): Check =>
    async (seams) => {
      const failures: string[] = [];
      const project = projectFor(engine);
      const before = (await rows(project)).length;
      const run = await drive(w, engine, project, ['one', 'two'], seams === undefined ? {} : { seams });
      if (run.error !== null) failures.push(`the run did not start: ${describeError(run.error)}`);
      const fresh = (await rows(project)).slice(before);
      const claude = engine === 'claude-code';
      const perTurn = claude ? 0.25 : 0.1;
      if (fresh.length !== 2) failures.push(`${String(fresh.length)} ledger rows, not one per reported turn`);
      for (const row of fresh) {
        if (row.reported_by !== engine)
          failures.push(`a row is not marked reported by ${engine} (${String(row.reported_by)})`);
        if (Number(row.cost_usd) !== perTurn)
          failures.push(`a row costs ${String(row.cost_usd)}, not the turn's ${String(perTurn)}`);
        if (row.billed !== !claude)
          failures.push(claude ? 'a subscription run is marked billed' : 'a key run is not billed');
        if (row.account_id !== (claude ? w.x.id : w.key.id)) failures.push('a row names another account');
        if (row.feature !== `engine.${engine}`) failures.push(`a row's feature is ${String(row.feature)}`);
        if (row.input_tokens !== (claude ? 100 : 50)) failures.push('a row lost the reported input tokens');
        if (row.session_id === null) failures.push('a row has no session context');
      }
      if (run.summary !== null && run.summary.reportedCostUsd !== perTurn * 2)
        failures.push(`the run reports ${String(run.summary.reportedCostUsd)} in all`);
      return failures;
    };
  const rows = async (project: string): Promise<Row[]> =>
    (
      await sql<Row>`select reported_by, billed, cost_usd, account_id, feature, input_tokens, output_tokens, session_id
                       from ai_ledger where project_id = ${project} and feature like 'engine.%'
                      order by created_at, id`.execute(w.t.handle.db)
    ).rows;

  // ── mutants ───────────────────────────────────────────────────────────────────────────────────────────────────
  /** The engine's output never reaches the relay (a broken stdout pipe / event feed). */
  const deafRelay: Seams = {
    adapter: { spawn: spawnWith((args, options) => [args, { ...options, stdio: ['pipe', 'ignore', 'pipe'] }]) },
  };
  /** Claude Code started without the permission-prompt hook: it decides on its own and no card is drawn. */
  const noHook: Seams = {
    adapter: {
      spawn: spawnWith((args, options) => {
        const at = args.indexOf('--permission-prompt-tool');
        if (at !== -1) args.splice(at, 2);
        return [args, options];
      }),
    },
  };
  /** OpenCode given `allow` for everything (a mode mapped wrongly): its prompts never reach a person. */
  const allowAll: Seams = {
    adapter: {
      spawn: spawnWith((args, options) => {
        const env = { ...(options.env ?? {}) };
        env['OPENCODE_CONFIG_CONTENT'] = JSON.stringify({
          permission: { edit: 'allow', bash: 'allow', webfetch: 'allow' },
        });
        return [args, { ...options, env }];
      }),
    },
  };
  /** The cost is written as an ordinary measured row (the ledger's own writer): nothing says the engine reported it. */
  const measuredLedger: Seams = {
    costs: () => ({
      async record(cost) {
        await w.inTenant(w.actor, (db) =>
          insertLedgerRow(db, {
            id: randomUUID(),
            orgId: w.actor.orgId,
            userId: w.actor.userId,
            projectId: cost.engine === 'claude-code' ? w.projects.p1 : w.projects.p4,
            role: 'coder',
            feature: `engine.${cost.engine}`,
            outcome: 'ok',
            accountId: cost.accountId,
            accountLabel: null,
            modelId: cost.modelId,
            tier: null,
            reason: null,
            hops: [],
            inputTokens: cost.inputTokens,
            outputTokens: cost.outputTokens,
            costUsd: cost.costUsd,
            costGap: null,
            at: w.t.now(),
            context: { kind: 'session', projectId: 'x', sessionId: 'x' },
          }),
        );
      },
    }),
  };

  for (const engine of ['claude-code', 'opencode'] as const) {
    it(`${engine}: probe finds the installed engine and nothing where it is absent`, async () => {
      const signal = new AbortController().signal;
      expect(await probeVersion({ binary: w.binaries[engine] }, w.projectsRoot, signal)).toEqual({
        version: engine === 'claude-code' ? '9.9.9' : '0.9.9',
      });
      expect(await probeVersion({ binary: `${w.binaries[engine]}-absent` }, w.projectsRoot, signal)).toBeNull();
    });
    it(`${engine}: messages relay both ways`, async () => {
      expect(await checkRelay(engine)()).toEqual([]);
      expect((await checkRelay(engine)(deafRelay)).length).toBeGreaterThan(0);
    }, 90_000);
    it(`${engine}: a permission prompt lands in the cards and its answer reaches the engine`, async () => {
      expect(await checkCards(engine)()).toEqual([]);
      expect((await checkCards(engine)(engine === 'claude-code' ? noHook : allowAll)).length).toBeGreaterThan(0);
    }, 90_000);
    it(`${engine}: the reported cost goes on the ledger, marked reported`, async () => {
      expect(await checkCost(engine)()).toEqual([]);
      expect((await checkCost(engine)(measuredLedger)).length).toBeGreaterThan(0);
    }, 90_000);
  }
}

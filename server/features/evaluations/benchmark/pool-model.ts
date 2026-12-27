/**
 * The model a benchmark run bills through the APP'S OWN POOLS (A5.43): a throwaway local engine (a fresh SQLite
 * database and data folder, removed at the end) started with the vendor keys of this process's environment, which
 * become its in-memory environment accounts (../../accounts/env-accounts.ts), and the evaluations' billed port
 * (../model.ts) over it. Every call is routed, billed and written to that engine's AI ledger like any other call of
 * the app, never sent around it; the run's ledger rows are read back before the engine is removed (`ledgerTotals`).
 *
 * It never opens the person's own data folder: a benchmark run must not read their memory, handoffs or accounts.
 */
import type { ModelPort } from '@cuckcode/agent-runtime';
import { sql } from 'kysely';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { sealingKey } from '../../accounts/context.ts';
import { ENV_ACCOUNT_IDS, type EnvVendor } from '../../accounts/env-accounts.ts';
import { billedStream } from '../../accounts/billing.ts';
import { setPool } from '../../accounts/service.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, localPrincipal } from '../../auth/local.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import type { AppServices } from '../../../core/module.ts';
import { billedModelPort } from '../../engine/model-port.ts';
import { EVALUATIONS_FEATURE_KEY } from '../model.ts';

export interface PoolEngine {
  readonly model: ModelPort;
  /** The engine's services (the quality lanes' ports are built against them: ./bench-quality.ts). */
  readonly services: AppServices;
  /** The engine's one person, as a session of theirs sees them. */
  principal(): Promise<Principal>;
  /** The ledger's totals for this engine so far (its calls only: the database is the run's own). */
  ledgerTotals(): Promise<LedgerTotals>;
  close(): Promise<void>;
}

export interface LedgerTotals {
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Dollars the ledger priced; null when any call had no price. */
  readonly costUsd: number | null;
  readonly unpricedCalls: number;
}

const KEYS: Readonly<Record<EnvVendor, string>> = {
  anthropic: 'ANTHROPIC_API_KEY',
  fireworks: 'FIREWORKS_API_KEY',
  'openai-compatible': 'OPENAI_API_KEY',
};

/**
 * An agent's reply (a whole file written in one `write_file`) is longer than an evaluation's answer: the evaluations'
 * own port caps output at 4,000 tokens, which ended B0's first trials `the model reached its output limit`. A run's
 * calls get the model's own ceiling (the catalogue clips it per model).
 */
export const BENCH_MAX_OUTPUT_TOKENS = 16_384;

/** Each vendor's API base, passed on with its key (a proxy, or a local llama.cpp server for `openai-compatible`). */
const BASE_URLS: Readonly<Record<EnvVendor, string>> = {
  anthropic: 'ANTHROPIC_BASE_URL',
  fireworks: 'FIREWORKS_BASE_URL',
  'openai-compatible': 'OPENAI_BASE_URL',
};

export interface PoolEngineOptions {
  /**
   * The vendors whose keys the engine gets (default: every key present). A local-model run passes only
   * `openai-compatible`, so no paid vendor's key is even in the engine: nothing can bill one.
   */
  readonly vendors?: readonly EnvVendor[];
  /** Read instead of `process.env` (a local run's own key and base URL). */
  readonly source?: Readonly<Record<string, string | undefined>>;
}

/** Starts the engine with the environment's vendor keys (and `env`, e.g. a quality arm). */
export async function poolEngine(
  env: Readonly<Record<string, string>> = {},
  options: PoolEngineOptions = {},
): Promise<PoolEngine> {
  const source = options.source ?? process.env;
  const allowed = options.vendors ?? (Object.keys(KEYS) as EnvVendor[]);
  const present = (Object.entries(KEYS) as [EnvVendor, string][]).filter(
    ([vendor, name]) => allowed.includes(vendor) && (source[name] ?? '') !== '',
  );
  const keys: Readonly<Record<string, string>> = Object.fromEntries(
    present.flatMap(([vendor, name]): (readonly [string, string])[] => {
      const base = source[BASE_URLS[vendor]] ?? '';
      return [[name, source[name] ?? ''], ...(base === '' ? [] : [[BASE_URLS[vendor], base] as const])];
    }),
  );
  const server: TestServer = await testServer({ ...keys, ...env });
  const owner = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID };
  const services = server.built.services;
  // The person's pool holds the environment's accounts, so the app's own routing pays with them.
  await setPool(
    { db: services.db, key: sealingKey(services), now: services.now },
    { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: '' },
    {
      level: 'person',
      ownerId: LOCAL_USER_ID,
      accountIds: present.map(([vendor]) => ENV_ACCOUNT_IDS[vendor]),
      borrowFrom: null,
    },
  );
  return {
    services,
    principal: () => localPrincipal(services.db, new Date()),
    model: {
      async *stream(request) {
        // Not inside a transaction: SQLite has one connection (../model.ts says why).
        // The call is PINNED to the run's model: the port alone routes by the job's chain, which sent the first local
        // smoke trial's calls out as `openai/gpt-5-mini` (llama-server answers any name with its loaded model, and the
        // trial was priced as GPT-5 mini). A call the walk still moved to another model is an error, never a result
        // filed under the wrong model.
        const pin = request.modelId ?? undefined;
        for await (const event of billedModelPort({
          billing: {
            env: { db: services.db, key: sealingKey(services), now: services.now },
            actor: { userId: owner.userId, orgId: owner.orgId, manager: false, roleId: '' },
          },
          featureKey: EVALUATIONS_FEATURE_KEY,
          maxOutputTokens: BENCH_MAX_OUTPUT_TOKENS,
          stream: (deps, billed) => billedStream(deps, pin === undefined ? billed : { ...billed, model: pin }),
        }).stream(request)) {
          if (event.type === 'done' && pin !== undefined && event.modelId !== pin)
            throw new Error(`the call was routed to ${event.modelId}, not the run's model ${pin}`);
          yield event;
        }
      },
    },
    async ledgerTotals() {
      const rows = await sql<{
        calls: number | string;
        input_tokens: number | string | null;
        output_tokens: number | string | null;
        priced: number | string | null;
        unpriced: number | string;
      }>`select count(*) as calls, sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens,
             sum(cost_usd) as priced, sum(case when cost_usd is null then 1 else 0 end) as unpriced
           from ai_ledger`
        .execute(services.db)
        .catch(() => ({ rows: [] }));
      const row = rows.rows[0];
      const unpriced = Number(row?.unpriced ?? 0);
      return {
        calls: Number(row?.calls ?? 0),
        inputTokens: Number(row?.input_tokens ?? 0),
        outputTokens: Number(row?.output_tokens ?? 0),
        costUsd: unpriced > 0 ? null : Number(row?.priced ?? 0),
        unpricedCalls: unpriced,
      };
    },
    close: () => server.close(),
  };
}

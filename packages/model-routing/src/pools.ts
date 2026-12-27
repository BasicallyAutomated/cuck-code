/**
 * Pool choice (A1c.6, A1c.7, A1c.8): which account pays. The caller passes the pools ORDERED most specific first
 * (project, organization, person, server default; a host inserts its own levels such as a linked Launch Site project
 * without this package changing). The most specific pool that exists wins, and work is STRICT inside it: it never
 * borrows an account outside the pool unless that pool names a fallback pool, and then each borrowed call is marked.
 *
 * Pure: the clock and the accounts' statuses come in as arguments; nothing here reads a secret (an AccountRef has none).
 */
import type { AccountRef, AccountStatus, BillingReason, Pool, PoolLevel, RolloverReason } from './types.ts';

/** The status an account has NOW: a limit whose reset time has passed is back (automatic return, A1c.9). */
export function effectiveStatus(status: AccountStatus, now: string): AccountStatus {
  if (status.kind === 'limited' && Date.parse(status.until) <= Date.parse(now)) return { kind: 'active' };
  if (status.kind === 'over-budget' && status.until !== null && Date.parse(status.until) <= Date.parse(now)) {
    return { kind: 'active' };
  }
  return status;
}

/** True when the account can serve this catalogue model: `serves` empty means every model of its vendor. */
export function accountServes(account: AccountRef, modelId: string): boolean {
  if (account.serves.length > 0) return account.serves.includes(modelId);
  return vendorOfModelId(modelId) === vendorKey(account.vendor);
}

/** A catalogue id is `<vendor>/<model>`: `anthropic/...`, `fireworks/...`, `openai/...`, `ollama/...`, `local/...`. */
const vendorOfModelId = (modelId: string): string => modelId.slice(0, Math.max(0, modelId.indexOf('/')));

/** The id prefix each vendor kind's models use. */
function vendorKey(vendor: AccountRef['vendor']): string {
  return vendor === 'openai-compatible' ? 'openai' : vendor;
}

export type PoolChoice =
  | { readonly kind: 'chosen'; readonly account: AccountRef; readonly reason: BillingReason }
  | {
      /** Every account of the pool (and its named fallback pool, when allowed) is used up or cannot serve the model. */
      readonly kind: 'park';
      readonly until: string | null;
      readonly reason: RolloverReason | 'no-account';
    }
  | {
      /** A named account was asked for and is missing/unusable: a refusal, NEVER the first match (A1c.8). */
      readonly kind: 'refused';
      readonly why: 'missing-named-account' | 'named-account-not-in-pool' | 'named-account-unavailable';
      readonly accountId: string;
    };

export interface ChooseOptions {
  /** The model the call will use; null answers "who would pay" without a model (the Billed-to line): serving is then not checked. */
  readonly modelId: string | null;
  readonly now: string;
  /** Accounts the call already tried this step (a spent one is skipped on the retry). */
  readonly exclude?: readonly string[];
  /** A feature pinned to one named account (AI Manager `apiKeyName` style): refused, never replaced, if unusable. */
  readonly namedAccountId?: string;
  /**
   * True for one of the host's OWN API calls (its memory learner, a chain, an OpenCode run on a key): a Claude
   * subscription is pass-through only (A0.7: it runs the unmodified `claude` binary as its person, never an API call),
   * so it cannot serve such a call and is skipped before anything opens its (empty) credential, whatever its pool
   * position. Absent (false): neutral, as "Billed to" and a peer's leased Claude Code run ask, where a subscription
   * at the head of the pool is the answer.
   */
  readonly apiCallsOnly?: boolean;
}

function usable(account: AccountRef, options: ChooseOptions): 'ok' | RolloverReason | 'cannot-serve' | 'excluded' {
  if (options.exclude?.includes(account.id) === true) return 'excluded';
  if (options.apiCallsOnly === true && account.kind !== 'api-key') return 'cannot-serve';
  if (options.modelId !== null && !accountServes(account, options.modelId)) return 'cannot-serve';
  const status = effectiveStatus(account.status, options.now);
  if (status.kind === 'active') return 'ok';
  if (status.kind === 'limited') return status.reason;
  if (status.kind === 'over-budget') return 'budget';
  return 'billing';
}

const sameOwner = (pool: Pool, level: PoolLevel, ownerId: string | null): boolean =>
  pool.level === level && pool.ownerId === ownerId;

/**
 * Chooses the paying account. `pools` is ordered most specific first; the FIRST pool is the work's own, and only it
 * (plus the fallback pool it explicitly names) is consulted: a less specific pool is a default for work with no pool
 * of its own, never a quiet second source.
 */
export function chooseAccount(
  pools: readonly Pool[],
  accounts: ReadonlyMap<string, AccountRef>,
  options: ChooseOptions,
): PoolChoice {
  const own = pools.find((pool) => pool.accountIds.length > 0);
  if (options.namedAccountId !== undefined) {
    return chooseNamed(own, accounts, options, options.namedAccountId);
  }
  if (own === undefined) return { kind: 'park', until: null, reason: 'no-account' };

  let until: string | null = null;
  let reason: RolloverReason | 'no-account' = 'no-account';
  const scan = (pool: Pool, borrowed: boolean): PoolChoice | null => {
    for (const [position, id] of pool.accountIds.entries()) {
      const account = accounts.get(id);
      if (account === undefined) continue;
      const verdict = usable(account, options);
      if (verdict === 'ok') {
        return {
          kind: 'chosen',
          account,
          reason: { accountId: id, poolLevel: pool.level, poolOwnerId: pool.ownerId, poolPosition: position, borrowed },
        };
      }
      if (verdict !== 'cannot-serve' && verdict !== 'excluded') {
        reason = verdict;
        const status = effectiveStatus(account.status, options.now);
        const candidate =
          status.kind === 'limited' ? status.until : status.kind === 'over-budget' ? status.until : null;
        if (candidate !== null && (until === null || Date.parse(candidate) < Date.parse(until))) until = candidate;
      }
    }
    return null;
  };

  const direct = scan(own, false);
  if (direct !== null) return direct;
  if (own.borrowFrom !== null) {
    const { level, ownerId } = own.borrowFrom;
    const lender = pools.find((pool) => sameOwner(pool, level, ownerId));
    if (lender !== undefined) {
      const borrowed = scan(lender, true);
      if (borrowed !== null) return borrowed;
    }
  }
  return { kind: 'park', until, reason };
}

function chooseNamed(
  own: Pool | undefined,
  accounts: ReadonlyMap<string, AccountRef>,
  options: ChooseOptions,
  namedId: string,
): PoolChoice {
  const account = accounts.get(namedId);
  if (account === undefined) return { kind: 'refused', why: 'missing-named-account', accountId: namedId };
  // Pooled work may only name an account of its own pool (or its named fallback); a named account elsewhere is
  // cross-company billing by another route.
  if (own !== undefined && !own.accountIds.includes(namedId)) {
    return { kind: 'refused', why: 'named-account-not-in-pool', accountId: namedId };
  }
  if (usable(account, options) !== 'ok')
    return { kind: 'refused', why: 'named-account-unavailable', accountId: namedId };
  const position = own === undefined ? 0 : own.accountIds.indexOf(namedId);
  return {
    kind: 'chosen',
    account,
    reason: {
      accountId: namedId,
      poolLevel: own?.level ?? 'server',
      poolOwnerId: own?.ownerId ?? null,
      poolPosition: Math.max(0, position),
      borrowed: false,
    },
  };
}

/** Default pool order: subscriptions first (already paid for), then API keys; the owner may reorder per pool. */
export function defaultOrder(ids: readonly string[], accounts: ReadonlyMap<string, AccountRef>): readonly string[] {
  const rank = (id: string): number => (accounts.get(id)?.kind === 'claude-subscription' ? 0 : 1);
  return [...ids].sort((a, b) => rank(a) - rank(b));
}

/**
 * The mis-billed check (A1c.11): a ledger row's account must be in the pool that applied to its work (or, when the
 * row says it borrowed, in the named fallback pool). Pure, so the ledger report and the verifier share it.
 */
export function isMisbilled(
  row: { readonly accountId: string; readonly borrowed: boolean },
  pools: readonly Pool[],
): boolean {
  const own = pools.find((pool) => pool.accountIds.length > 0);
  if (own === undefined) return false;
  if (own.accountIds.includes(row.accountId)) return false;
  if (row.borrowed && own.borrowFrom !== null) {
    const { level, ownerId } = own.borrowFrom;
    const lender = pools.find((pool) => sameOwner(pool, level, ownerId));
    return lender?.accountIds.includes(row.accountId) !== true;
  }
  return true;
}

/**
 * The billing router: one model call, paid by the right account, recorded honestly (A1c.4 to A1c.9, A1c.11).
 *
 *  1. WHICH MODEL: the role's chain (the organisation's own, or the shipped one) is walked for the call's needs;
 *     a model lacking a capability is skipped with a recorded hop; a fallback never leaves its tier. A model the
 *     PERSON picked (`personPicked`) walks no chain: it answers, on any of their accounts that serve it, or the call
 *     fails with `PickedModelError` saying why (./picked-model.ts); another model never answers in its place.
 *     So does a model a worker's PARENT named (`parentNamed`): its failure is said for the parent.
 *  2. WHO PAYS: the pools that apply (project, organisation, person, server default) choose an account, strictly. A
 *     named account that is missing or outside the pool is REFUSED, never replaced by the first match.
 *  3. THE KEY: opened from the vault for this call only, handed to the vendor's adapter, never returned or logged.
 *  4. SPENT: a 429 / billing refusal / reached budget marks the account limited until its reset and the call moves to
 *     the pool's next account at this step boundary. Nothing moves once a token has streamed (that would be mid-step).
 *     A pool that is used up PARKS the work with a notice; it never reaches for another company's account.
 *  5. THE ROW: one ledger row per call, with account, why (pool, position, borrowed), every hop, tokens and cost
 *     (null with a named gap when the model has no price, never zero).
 *
 * Nothing that carries a prompt, an answer or a key is written to the ledger or the log.
 */
import {
  isServiceModel,
  budgetSpent,
  catalogueOf,
  chainFor,
  chooseAccount,
  classifySpent,
  costOf,
  decideRollover,
  defaultChains,
  hop,
  usableCatalogue,
  walkChain,
  type AccountRef,
  type BillingReason,
  type Capability,
  type Catalogue,
  type ChainEntry,
  type HopRecord,
  type Pool,
  type Role,
  type Tier,
} from '@cuckcode/model-routing';
import { randomUUID } from 'node:crypto';
import { providerForAccount } from '../../core/llm/account-provider.ts';
import type { LedgerContext } from '@cuckcode/agent-runtime';
import {
  ProviderError,
  type ModelEvent,
  type ModelMessage,
  type ModelProvider,
  type ModelToolDef,
} from '../../core/llm/types.ts';
import { SecretRegistry, scrubShapes, type CredentialVault } from '../../core/secrets/index.ts';
import { insertLedgerRow, type LedgerInsert } from '../ledger/repo.ts';
import { checkSpend, spentWords, type SpendCall, type SpendDecision } from '../spend-limits/check.ts';
import { systemOf, type SpendLimitPark, type SpendSystemKey } from '../../../src/api/contract/index.ts';
import { chainInForce, chainsInForce } from '../models/defaults.ts';
import { accountsDb, statusOf, toAccountRef, windowEnd, windowStart, type AccountRow } from './repo.ts';
import { clearEnvLimit, isEnvAccountId, markEnvLimited } from './env-accounts.ts';
import { applicablePools, spendIn, usableAccounts, vaultOf, type AccountsEnv, type Actor } from './service.ts';
import { refOfAccount } from './vault.ts';
import { checkWords, keyHoldUntil, probeAccountKey, vendorWords, type KeyProbe } from './key-check.ts';
import { FirstWordTimeout, firstWordBound } from './first-word.ts';
import { pickedModelFailure, PickedModelError } from './picked-model.ts';
import { pickedAccountFor, pickedPool } from './session-picks.ts';
import { currentLedgerReply, type LedgerReplyScope } from '../ledger/reply-scope.ts';
import type { Secret } from '../../core/secrets/index.ts';
import { billingHeld, TRIPPED_CALL } from '../spend-tripwire/hold.ts';

export interface BilledRequest {
  readonly role: Role;
  readonly featureKey?: string | null;
  readonly projectId: string | null;
  readonly system?: string;
  readonly messages: readonly ModelMessage[];
  readonly maxOutputTokens: number;
  /**
   * `maxOutputTokens` is only a fallback: each hop asks up to its model's own output limit from the catalogue (an
   * agent turn: GLM 5.3 lists 16,384 and was held to 8,192, cutting a large write; apphost 2026-11-25).
   */
  readonly upToModelLimit?: boolean;
  readonly needs?: readonly Capability[];
  /** The router's tier for this call; by default the first capable chain entry's. */
  readonly tier?: Tier;
  /**
   * A model the call is pinned to (a ladder entry's, A2.39): tried first, then the chain's fallbacks in ITS tier, so
   * a pin never changes tier and every hop is still recorded. Not in the catalogue: the chain walks as without it.
   */
  readonly model?: string;
  /**
   * `model` is the person's own pick (a message's or a session's model, never Auto: ../sessions/hosting.ts ›
   * `pinnedRequest`, for the main reply's calls only). Then NO chain is walked: only that model may answer, on any of
   * the person's accounts that serve it, and when none can the call throws `PickedModelError` (./picked-model.ts)
   * saying why. Another model is never used in its place (2026-11-25).
   */
  readonly personPicked?: boolean;
  /**
   * `model` is the one a worker's PARENT named for it (../sessions/hosting.ts › `parentNamed`: start_subagent's model,
   * an escalation to a model, a ladder entry). As `personPicked`: no chain is walked, and when the model cannot answer
   * the call throws `PickedModelError` said for the parent. Reported 2026-12-14: Qwen workers' calls failed over to
   * Claude Sonnet in the chain, and their progress said Sonnet mid-run.
   */
  readonly parentNamed?: boolean;
  /**
   * How long a hop may say nothing before it fails as a timeout (./first-word.ts: its server's own "starting"/"busy"
   * wait aside): the pick's words then say its model did not start answering, a chain goes on to its next model.
   * Unset: no bound (a call that never answers waits for its provider's own limit).
   */
  readonly firstWordMs?: number;
  /**
   * The call answers the person's own message or Retry (../sessions/hosting.ts › `pinnedRequest`: the reply's own
   * coder calls, Auto or a pick). Their word: an account held for billing ("out of credit") that is the only one left to
   * pay is tried ONCE per reply all the same. It answers: the hold is lifted. It refuses: it is held again.
   */
  readonly personsWord?: boolean;
  /** How hard the model thinks (a ladder entry's or a session's `/effort`): handed to the provider. */
  readonly effort?: 'low' | 'medium' | 'high' | 'max';
  /** A feature pinned to ONE named account: refused if it is missing or outside the pool, never replaced. */
  readonly namedAccountId?: string;
  /**
   * The chat's own API account per platform (vendor → account id; ./session-picks.ts): a model of a picked platform is
   * paid by that account alone. Absent, or a platform it does not name: the pools.
   */
  readonly vendorAccounts?: Readonly<Record<string, string>>;
  /** Tools the model may call (an agent's turn, A2.2). */
  readonly tools?: readonly ModelToolDef[];
  /** The call must call this tool (it is offered alone): the provider forces it where its vendor can. */
  readonly toolChoice?: string;
  /** The agent context the call is for (A2.35): written on every row the call makes, parked and failed ones too. */
  readonly context?: LedgerContext | null;
  /**
   * Why a model may not serve this call (its vendor blocked for the work, the organisation's AI policy: A4b.1,
   * A4b.4; server/features/governance), or null. The chain walk skips it with a `blocked` hop and goes on in its tier.
   */
  readonly blocked?: (modelId: string) => string | null;
  readonly signal: AbortSignal;
}

/**
 * The work cannot be paid for right now. `until` is when an account comes back (null: unknown / none). A spend limit
 * that stops the work (`spend-limit`, server/features/spend-limits) carries what the session's banner says.
 */
export class ParkedError extends Error {
  readonly until: string | null;
  readonly why:
    'pool-used-up' | 'no-account' | 'named-account-refused' | 'no-capable-model' | 'blocked' | 'spend-limit';
  readonly spendLimit: SpendLimitPark | null;
  constructor(
    why: ParkedError['why'],
    until: string | null,
    message: string,
    spendLimit: SpendLimitPark | null = null,
  ) {
    super(message);
    this.name = 'ParkedError';
    this.why = why;
    this.until = until;
    this.spendLimit = spendLimit;
  }
}

/**
 * The spend tripwire holds every model this call could use (each bills: ../spend-tripwire/hold.ts). A `blocked` park,
 * so the call's answer says why (../engine/model-port.ts); a picked model's call says it too, never "unavailable".
 */
export class TripwireHeldError extends ParkedError {
  constructor() {
    super('blocked', null, TRIPPED_CALL);
    this.name = 'TripwireHeldError';
  }
}

/**
 * A spend limit that DOWNGRADES at 100% reached for a call with no cheaper model to move to (a check, the router):
 * nothing was sent. The caller takes its cheaper path: a check answers "skipped: limit reached" and the person reviews,
 * the router's message runs on the ladder's default entry (server/features/sessions/hosting.ts).
 */
export class SpendLimitDowngradeError extends Error {
  readonly limitId: string;
  readonly scopeLabel: string;
  constructor(park: SpendLimitPark) {
    super(`skipped: limit reached (${park.scopeLabel}: ${spentWords(park)})`);
    this.name = 'SpendLimitDowngradeError';
    this.limitId = park.limitId;
    this.scopeLabel = park.scopeLabel;
  }
}

/** The systems a downgrade SKIPS (their work has a cheaper path of its own); every other one moves to a cheaper model. */
const SKIPPED_ON_DOWNGRADE: ReadonlySet<SpendSystemKey> = new Set([
  'auto-reviewer',
  'other-checks',
  'router',
  'router-legacy',
]);

/** "Paused: project Web app limit reached ($20.31 of $20.00 this week)." */
export function spendParkMessage(park: SpendLimitPark, scopeKind: string): string {
  const what =
    scopeKind === 'app' ? 'the app’s' : scopeKind === 'system' ? park.scopeLabel : `${scopeKind} ${park.scopeLabel}`;
  return `Paused: ${what} limit reached (${spentWords(park)}). Raise the limit, or resume it until the window resets.`;
}

export interface BillingDeps {
  readonly env: AccountsEnv;
  readonly actor: Actor;
  /** Builds the vendor adapter for an account's opened key. Tests point it at a stand-in server. */
  readonly providerFor?: typeof providerForAccount;
  readonly catalogue?: Catalogue;
  /** The credential store (default: the sealed Postgres vault). */
  readonly vault?: CredentialVault;
  /**
   * Asks the vendor whether a refused key really is refused (./key-check.ts). Tests point it at a stand-in; the
   * negative control sets `confirmKeyRejections: false` (the old behaviour: one 401 benches the key).
   */
  readonly probe?: KeyProbe;
  readonly confirmKeyRejections?: boolean;
  /** The wait before a rate-limited picked model is tried once more on the same account (tests pass a stand-in). */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** The pure decisions, injectable so the verifier can swap in a broken one (mutation testing). */
  readonly decide?: {
    readonly choose?: typeof chooseAccount;
    readonly classify?: typeof classifySpent;
    readonly scrub?: (registry: SecretRegistry, text: string) => string;
  };
}

export type BilledEvent =
  | ModelEvent
  | {
      readonly type: 'billing';
      readonly modelId: string;
      readonly reason: BillingReason;
      readonly accountLabel: string;
    }
  | {
      /** Last, after the row is written: the tier that answered and every hop the call took (A2.32 reads them). */
      readonly type: 'billed';
      readonly modelId: string;
      readonly tier: Tier;
      readonly hops: readonly HopRecord[];
      readonly costUsd: number | null;
    };

interface Attempt {
  readonly row: AccountRow;
  readonly reason: BillingReason;
}

/** Marks accounts whose own budget is reached as over-budget until the window ends, and frees those under it again. */
export async function syncBudgets(env: AccountsEnv, rows: readonly AccountRow[]): Promise<void> {
  const db = accountsDb(env.db);
  const now = env.now();
  for (const row of rows) {
    if (row.budget_limit === null || row.budget_window === null || row.status === 'revoked') continue;
    const from = windowStart(row.budget_window, now);
    const to = windowEnd(row.budget_window, from);
    const spent = await spendIn(env.db, row.id, from, to);
    const signal = budgetSpent({ limit: Number(row.budget_limit), windowEndsAt: to.toISOString() }, spent.spent ?? 0);
    if (signal !== null && statusOf(row, now).kind !== 'over-budget') {
      await db
        .updateTable('ai_accounts')
        .set({
          status: 'over-budget',
          limited_until: to,
          last_limit_at: now,
          last_limit_reason: 'budget',
          last_limit_until: to,
        })
        .where('id', '=', row.id)
        .execute();
    } else if (signal === null && row.status === 'over-budget') {
      await db
        .updateTable('ai_accounts')
        .set({ status: 'active', limited_until: null })
        .where('id', '=', row.id)
        .execute();
    }
  }
}

export async function markLimited(
  env: AccountsEnv,
  accountId: string,
  until: string,
  reason: 'rate-limit' | 'billing' | 'budget' | 'usage-limit' | 'key-rejected',
): Promise<void> {
  const at = env.now();
  // An environment account has no row: its limit is remembered in this process, beside its key (L.4).
  if (isEnvAccountId(accountId)) {
    markEnvLimited(env.key, accountId, new Date(until), reason, at);
    return;
  }
  await accountsDb(env.db)
    .updateTable('ai_accounts')
    .set({
      status: 'limited',
      limited_until: new Date(until),
      limited_reason: reason,
      last_limit_at: at,
      last_limit_reason: reason,
      last_limit_until: new Date(until),
    })
    .where('id', '=', accountId)
    .where('status', '<>', 'revoked')
    .execute();
}

/** Whether an account is held now because its vendor refused it for billing (out of credit). */
export const isBillingHold = (row: AccountRow, now: Date): boolean => {
  const status = statusOf(row, now);
  return status.kind === 'limited' && status.reason === 'billing';
};

/** Lifts a billing hold: the account is active again (any other limit it has is left as it is). */
export async function liftBillingHold(env: AccountsEnv, accountId: string): Promise<void> {
  if (isEnvAccountId(accountId)) {
    clearEnvLimit(env.key, accountId);
    return;
  }
  await accountsDb(env.db)
    .updateTable('ai_accounts')
    .set({ status: 'active', limited_until: null, limited_reason: null })
    .where('id', '=', accountId)
    .where('status', '=', 'limited')
    .where('limited_reason', '=', 'billing')
    .execute();
}

/** The billing-held accounts each reply already tried on the person's word (once per reply, never once per step). */
const resumedIn = new WeakMap<LedgerReplyScope, Set<string>>();

/** How long a model that refused a reviewer check is set aside for reviews (then it is tried again). */
export const REVIEWER_DEAD_ROUTE_MS = 10 * 60_000;
const deadReviewerRoutes = new Map<string, number>();

/** The model refused a reviewer check at `at`: later reviews try the rest of the chain first for a while. */
export function markReviewerRouteDead(modelId: string, at: number): void {
  deadReviewerRoutes.set(modelId, at + REVIEWER_DEAD_ROUTE_MS);
  if (deadReviewerRoutes.size > 200) deadReviewerRoutes.delete(deadReviewerRoutes.keys().next().value as string);
}

export function reviewerRouteDead(modelId: string, at: number): boolean {
  const until = deadReviewerRoutes.get(modelId);
  if (until === undefined) return false;
  if (until <= at) {
    deadReviewerRoutes.delete(modelId);
    return false;
  }
  return true;
}

/** Forgets every set-aside reviewer model (a test's reset). */
export function clearReviewerRoutes(): void {
  deadReviewerRoutes.clear();
}

/** A short wait that ends early when the call is stopped. */
const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/** Read afresh (a function, so a check made before an `await` is not taken as still true after it). */
const isAborted = (signal: AbortSignal): boolean => signal.aborted;

/** How long a rate-limited picked model waits before its one retry on the same account: its reset, at most 10 s. */
export const PICK_RATE_RETRY_MAX_MS = 10_000;
const PICK_RATE_RETRY_DEFAULT_MS = 2_000;

/** What a person-picked call saw, read when it fails (./picked-model.ts). */
interface PickState {
  readonly hops: HopRecord[];
  rows: readonly AccountRow[];
}

export async function* billedStream(deps: BillingDeps, asked: BilledRequest): AsyncGenerator<BilledEvent> {
  const picked = asked.model;
  // Only the named model may answer: the person's pick, or the model a worker's parent named (said for the parent).
  const by = asked.personPicked === true ? 'person' : asked.parentNamed === true ? 'parent' : null;
  if (by === null || picked === undefined) {
    yield* routedStream(deps, asked, null);
    return;
  }
  const pick: PickState = { hops: [], rows: [] };
  try {
    yield* routedStream(deps, asked, pick);
  } catch (error) {
    if (error instanceof PickedModelError) throw error.for(by);
    if (asked.signal.aborted) throw error;
    // A spend limit that STOPS the work is its own park (the session's banner says it and offers a resume); it never
    // moved to another model either.
    if (error instanceof ParkedError && error.why === 'spend-limit') throw error;
    if (error instanceof TripwireHeldError) throw error;
    // Read afresh: the call may have just held an account (a 402), and the reply says that hold, not the state before.
    const rows = await usableAccounts(deps.env, deps.actor).catch(() => pick.rows);
    const known = (deps.catalogue ?? usableCatalogue()).get(picked) ?? catalogueOf().get(picked);
    throw pickedModelFailure(
      { id: picked, name: known?.displayName ?? picked },
      { hops: pick.hops, rows, failure: error instanceof ProviderError ? error : null },
      deps.env.now(),
    ).for(by);
  }
}

async function* routedStream(
  deps: BillingDeps,
  asked: BilledRequest,
  pick: PickState | null,
): AsyncGenerator<BilledEvent> {
  const { env, actor } = deps;
  // The person's own pick (`personPicked`) or a worker's parent's (`parentNamed`): only that model may answer.
  const strict = pick !== null;
  // A spend limit that downgrades may move the call to a cheaper model (below): every later step reads `request`.
  let request = asked;
  // What the vendors list now (a retired model is not tried), with the shipped names, tiers and prices.
  const catalogue = deps.catalogue ?? usableCatalogue();
  const make = deps.providerFor ?? providerForAccount;
  const vault: CredentialVault = deps.vault ?? vaultOf(env, accountsDb(env.db), actor.orgId);
  // An environment key's account has no row for the ledger's account column to reference: its label says who paid.
  const ledgerAccountId = (row: AccountRow): string | null => (isEnvAccountId(row.id) ? null : row.id);
  const chooseAny = deps.decide?.choose ?? chooseAccount;
  // Every choice here is for one of this app's own API calls: a Claude subscription never serves one (A0.7).
  const choose: typeof chooseAccount = (pools, accounts, options) =>
    chooseAny(pools, accounts, { ...options, apiCallsOnly: true });
  const classify = deps.decide?.classify ?? classifySpent;
  const probe = deps.probe ?? probeAccountKey;
  const confirmRejections = deps.confirmKeyRejections ?? true;
  // Accounts whose refusal this call already checked with the vendor: a second refusal benches without asking again.
  const keyChecked = new Set<string>();
  const scrub = deps.decide?.scrub ?? ((registry: SecretRegistry, text: string) => registry.scrub(text));
  // Every key this call opens is registered, so a vendor's error that echoes one is censored before anything sees it.
  const known = new SecretRegistry();
  const clean = (error: unknown): Error => {
    // Its words are the app's (a model's name and a wait), never a vendor's: kept as it is, so the pick can say it.
    if (error instanceof FirstWordTimeout) return error;
    if (error instanceof ProviderError) {
      const message = scrub(known, error.message);
      return new ProviderError(error.failure, message, {
        evidence: {
          ...(error.evidence.status === undefined ? {} : { status: error.evidence.status }),
          ...(error.evidence.headers === undefined ? {} : { headers: error.evidence.headers }),
          message,
        },
      });
    }
    return error instanceof Error && request.signal.aborted
      ? error
      : new Error(scrub(known, error instanceof Error ? error.message : 'the call failed'));
  };
  const stamp = () => env.now().toISOString();
  // A picked call's hops are the failure's evidence (./picked-model.ts): the same list, read by `billedStream`.
  const hops: HopRecord[] = pick?.hops ?? [];
  // A rate-limited picked model is tried once more on the same account, after a short wait (`PICK_RATE_RETRY_MAX_MS`).
  const rateRetried = new Set<string>();
  const sleep = deps.sleep ?? pause;
  // The person's word (a Retry, a new message): a billing hold is tried once in this reply (`personsWord`).
  const reply = currentLedgerReply();
  const resumed = reply === null ? new Set<string>() : (resumedIn.get(reply) ?? new Set<string>());
  if (reply !== null) resumedIn.set(reply, resumed);
  const base = (): Pick<
    LedgerInsert,
    'id' | 'orgId' | 'userId' | 'projectId' | 'role' | 'feature' | 'at' | 'context'
  > => ({
    id: randomUUID(),
    context: request.context ?? null,
    orgId: actor.orgId,
    userId: actor.userId,
    projectId: request.projectId,
    role: request.role,
    feature: request.featureKey ?? null,
    at: env.now(),
  });

  // The organisation's own chains, then each job's default from the accounts it can bill and what the vendors list.
  const inForce = await chainsInForce(env.db, env, actor, catalogue);
  // The spend limits (server/features/spend-limits): the app's, the project's and the system's, before anything is
  // sent. A stop parks the work; a downgrade skips a check or the router, or moves the call to the cheapest Fast model.
  const spendApp = { db: env.db, key: env.key, now: env.now };
  const spendCall: SpendCall = {
    orgId: actor.orgId,
    userId: actor.userId,
    projectId: request.projectId,
    role: request.role,
    featureKey: request.featureKey ?? null,
    sessionId:
      request.context !== null && request.context !== undefined && 'sessionId' in request.context
        ? request.context.sessionId
        : null,
  };
  const refuseOnSpend = async (decision: Extract<SpendDecision, { limit: unknown }>): Promise<never> => {
    await insertLedgerRow(env.db, {
      ...base(),
      outcome: 'parked',
      accountId: null,
      accountLabel: null,
      modelId: request.model ?? null,
      tier: request.tier ?? null,
      reason: null,
      hops: [],
      costGap: null,
      errorCode: 'spend-limit',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: null,
    });
    if (decision.kind === 'downgrade') throw new SpendLimitDowngradeError(decision.park);
    throw new ParkedError(
      'spend-limit',
      decision.park.resetsAt,
      spendParkMessage(decision.park, decision.limit.scopeKind),
      decision.park,
    );
  };
  const spend = await checkSpend(spendApp, spendCall);
  if (spend.kind === 'stop') await refuseOnSpend(spend);
  if (spend.kind === 'downgrade' && strict && request.model !== undefined) {
    // A downgrade moves a call to a cheaper MODEL: never the person's pick. The work ends and says why.
    const park = spend.park;
    const name = catalogue.get(request.model)?.displayName ?? request.model;
    await refuseOnSpend(spend).catch(() => {
      throw new PickedModelError(
        request.model ?? '',
        name,
        'spend-limit',
        `the ${park.scopeLabel} spend limit is reached (${spentWords(park)}), and it allows only a cheaper model`,
      );
    });
  }
  if (spend.kind === 'downgrade') {
    const cheapest = SKIPPED_ON_DOWNGRADE.has(systemOf(request.role, request.featureKey ?? null, null))
      ? null
      : cheapestFast(catalogue, request.needs ?? [], (id) => inForce.payable(id));
    if (cheapest === null) await refuseOnSpend(spend);
    else request = { ...request, model: cheapest, tier: 'fast' };
  }
  const chain = chainInForce(inForce, request.role, request.featureKey ?? null);
  // A chain the person saved (Lab › Models) is theirs as written: every entry is a candidate whatever its tier, the way
  // the reviewer's always is. A shipped default keeps its tier rule. (2026-11-25: the supervisor asks for the Fast tier,
  // and a saved Fast chain of local Qwen — a Standard-tier model — was dropped without a hop and ran on Fireworks.)
  const ownChain = chain !== null && inForce.own.includes(chain);
  const pinned = request.model === undefined ? undefined : catalogue.get(request.model);
  if (strict && pinned === undefined) {
    const id = request.model ?? '';
    const known = catalogueOf().get(id);
    hops.push(hop(id, known?.tier ?? request.tier ?? 'standard', 'not-listed', 'not listed by its vendor', stamp()));
    await insertLedgerRow(env.db, {
      ...base(),
      outcome: 'failed',
      accountId: null,
      accountLabel: null,
      modelId: id,
      tier: known?.tier ?? request.tier ?? null,
      reason: null,
      hops,
      costGap: 'the picked model is not listed by its vendor',
      errorCode: 'not-listed',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: null,
    });
    throw new PickedModelError(
      id,
      known?.displayName ?? id,
      'not-offered',
      'its vendor does not list it right now (retired, or its server is not answering its model list)',
    );
  }
  const tier = pinned?.tier ?? request.tier;
  const entries =
    pinned !== undefined && strict
      ? // The person's pick, alone: its chain entry's effort, when the chain names it, and nothing after it.
        [chain?.entries.find((entry) => entry.modelId === pinned.id) ?? { modelId: pinned.id }]
      : chain === null
        ? null
        : pinned === undefined
          ? chain.entries
          : [{ modelId: pinned.id }, ...chain.entries.filter((entry) => entry.modelId !== pinned.id)];
  // An entry nobody can pay for, or one the vendor retired, is skipped with a hop that says so (never silently).
  const everKnown = catalogueOf();
  const unpaid = (modelId: string): string | null => (inForce.payable(modelId) ? null : 'no-account');
  const walkOf = (list: readonly ChainEntry[] | null, use: { blocks: boolean; accounts: boolean }) =>
    list === null
      ? null
      : walkChain(list, catalogue, {
          needs: request.needs ?? [],
          ...(request.role === 'reviewer' || ownChain ? { anyTier: true } : {}),
          ...(tier === undefined ? {} : { tier }),
          now: stamp(),
          known: everKnown,
          ...(use.blocks && request.blocked !== undefined ? { blocked: request.blocked } : {}),
          ...(use.accounts ? { unpaid } : {}),
        });
  const walk = walkOf(entries, { blocks: true, accounts: true });
  // Nothing usable only because of blocks or the AI policy (A4b.4): said as that, never as "no capable model".
  const blocked = request.blocked;
  if (
    walk === null &&
    entries !== null &&
    blocked !== undefined &&
    walkOf(entries, { blocks: false, accounts: true }) !== null
  ) {
    const reasons = new Set<string>();
    for (const entry of entries) {
      const model = catalogue.get(entry.modelId);
      const why = model === undefined ? null : blocked(model.id);
      if (model === undefined || why === null) continue;
      reasons.add(why);
      hops.push(hop(model.id, model.tier, 'blocked', why, stamp()));
    }
    await insertLedgerRow(env.db, {
      ...base(),
      outcome: 'failed',
      accountId: null,
      accountLabel: null,
      modelId: null,
      tier: tier ?? null,
      reason: null,
      hops,
      costGap: 'every model the chain could use is blocked or outside the AI policy',
      errorCode: 'blocked',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: null,
    });
    throw new ParkedError('blocked', null, `Every model this work could use is blocked: ${[...reasons].join('; ')}.`);
  }
  // Nothing usable only because no account pays for it (or, with no account at all, no default could be built): the
  // work waits for a key, as it always has, with each unpaid model named in the hops.
  const couldRun =
    entries === null || entries.length > 0
      ? entries
      : (chainFor(defaultChains({ models: [...catalogue.values()] }), request.role)?.entries ?? null);
  const withoutAccounts = walk === null ? walkOf(couldRun, { blocks: true, accounts: false }) : null;
  if (walk === null && withoutAccounts !== null) {
    for (const entry of couldRun ?? []) {
      const model = catalogue.get(entry.modelId);
      if (model !== undefined && unpaid(model.id) !== null)
        hops.push(hop(model.id, model.tier, 'account-unavailable', 'no-account', stamp()));
    }
    await insertLedgerRow(env.db, {
      ...base(),
      outcome: 'parked',
      accountId: null,
      accountLabel: null,
      modelId: withoutAccounts.candidates[0]?.modelId ?? null,
      tier: withoutAccounts.tier,
      reason: null,
      hops,
      costGap: null,
      errorCode: 'no-account',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: null,
    });
    throw new ParkedError('no-account', null, 'No account can pay for this work.');
  }

  if (walk === null) {
    await insertLedgerRow(env.db, {
      ...base(),
      outcome: 'failed',
      accountId: null,
      accountLabel: null,
      modelId: null,
      tier: tier ?? null,
      reason: null,
      hops,
      costGap: 'no model in the chain can serve this call',
      errorCode: 'no-capable-model',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: null,
    });
    if (strict && pinned !== undefined) {
      const lacking = (request.needs ?? []).filter((need) => !pinned.capabilities.includes(need));
      throw new PickedModelError(
        pinned.id,
        pinned.displayName,
        'no-capability',
        lacking.length === 0
          ? 'it cannot serve this call'
          : `it can't do what this message needs (${lacking.join(', ')})`,
      );
    }
    throw new ParkedError('no-capable-model', null, 'No model in the chain can serve this call.');
  }
  hops.push(...walk.skipped);

  let parkedUntil: string | null = null;
  let parkedWhy: ParkedError['why'] = 'no-account';
  // The last outage or timeout (every candidate may have had one): when no account parked, THAT is the answer, not
  // "No account can pay" (an unreachable vendor read as a missing key; overnight 2026-11-19).
  let outage: unknown = null;
  let parked = false;
  // A reviewer skips a model that refused it lately while another model of its chain is still in play.
  const nowMs = env.now().getTime();
  const reviewerAlive =
    request.role === 'reviewer'
      ? walk.candidates.filter((candidate) => !reviewerRouteDead(candidate.modelId, nowMs)).length
      : walk.candidates.length;
  let spendSkipped: Extract<SpendDecision, { limit: unknown }> | null = null;
  // The spend tripwire holds this app's billed calls (../spend-tripwire/hold.ts): a billed model is passed over, so a
  // chain with a $0 model of the person's own goes on there.
  let tripwireHeld = false;
  for (const candidate of walk.candidates) {
    if (request.role === 'reviewer' && reviewerAlive > 0 && reviewerRouteDead(candidate.modelId, nowMs)) {
      hops.push(hop(candidate.modelId, candidate.tier, 'error', 'refused lately: skipped for the reviewer', stamp()));
      continue;
    }
    if (await billingHeld(env.db, actor.orgId, catalogue.get(candidate.modelId))) {
      tripwireHeld = true;
      hops.push(hop(candidate.modelId, candidate.tier, 'blocked', 'spend tripwire: billed models are paused', stamp()));
      continue;
    }
    // A model's own limit: a reached one is passed over for the chain's next model (a stop parks the work).
    const modelSpend = await checkSpend(spendApp, { ...spendCall, modelId: candidate.modelId }, { scopes: ['model'] });
    if (modelSpend.kind === 'stop') await refuseOnSpend(modelSpend);
    if (modelSpend.kind === 'downgrade') {
      spendSkipped = modelSpend;
      hops.push(
        hop(candidate.modelId, candidate.tier, 'blocked', `spend limit: ${modelSpend.park.scopeLabel}`, stamp()),
      );
      continue;
    }
    const tried: string[] = [];
    for (;;) {
      await syncBudgets(env, await usableAccounts(env, actor));
      const rows = await usableAccounts(env, actor);
      if (pick !== null) pick.rows = rows;
      const refs: ReadonlyMap<string, AccountRef> = new Map(rows.map((row) => [row.id, toAccountRef(row, env.now())]));
      // The chat picked this platform's account (./session-picks.ts): it alone pays for this model, never another key.
      const picked = pickedAccountFor(request.vendorAccounts, refs, candidate.modelId);
      const pools: Pool[] =
        picked === null ? [...(await applicablePools(env, actor, request.projectId))] : [pickedPool(picked)];
      const options = {
        modelId: candidate.modelId,
        now: stamp(),
        exclude: tried,
        ...(request.namedAccountId === undefined ? {} : { namedAccountId: request.namedAccountId }),
      };
      let choice = choose(pools, refs, options);
      // Nobody can pay but an account held for billing, and the person asked (a Retry, a new message): it is tried once,
      // as if active. They may have topped it up a moment ago; the vendor's answer decides, not a timer.
      let resuming: string | null = null;
      if (choice.kind !== 'chosen' && request.personsWord === true) {
        const held = rows.filter(
          (row) => isBillingHold(row, env.now()) && !tried.includes(row.id) && !resumed.has(row.id),
        );
        const asActive = new Map(refs);
        for (const row of held) asActive.set(row.id, { ...toAccountRef(row, env.now()), status: { kind: 'active' } });
        const again = held.length === 0 ? choice : choose(pools, asActive, options);
        if (again.kind === 'chosen') {
          choice = again;
          resuming = again.account.id;
          resumed.add(resuming);
        }
      }
      if (choice.kind === 'refused') {
        hops.push(hop(candidate.modelId, candidate.tier, 'account-unavailable', choice.why, stamp()));
        await insertLedgerRow(env.db, {
          ...base(),
          outcome: 'parked',
          accountId: null,
          accountLabel: null,
          modelId: candidate.modelId,
          tier: candidate.tier,
          reason: null,
          hops,
          costGap: null,
          errorCode: 'named-account-refused',
          inputTokens: 0,
          outputTokens: 0,
          costUsd: null,
        });
        // A named account that is refused is a refusal of the WORK, not a reason to try another account or model.
        throw new ParkedError('named-account-refused', null, `The named account was refused (${choice.why}).`);
      }
      if (choice.kind === 'park') {
        parked = true;
        hops.push(hop(candidate.modelId, candidate.tier, 'account-unavailable', choice.reason, stamp()));
        if (choice.until !== null && (parkedUntil === null || choice.until < parkedUntil)) parkedUntil = choice.until;
        parkedWhy = choice.reason === 'no-account' ? 'no-account' : 'pool-used-up';
        break; // this model has no payer: the next same-tier model may (another vendor's account)
      }
      const attempt: Attempt = {
        row: rows.find((row) => row.id === choice.account.id) as AccountRow,
        reason: choice.reason,
      };
      const opened = await providerOf(vault, make, attempt.row, known);
      const provider = opened.provider;
      if (provider === null) {
        tried.push(attempt.row.id);
        hops.push(
          hop(
            candidate.modelId,
            candidate.tier,
            'account-unavailable',
            'no usable credential',
            stamp(),
            attempt.row.id,
          ),
        );
        continue;
      }
      const model = catalogue.get(candidate.modelId);
      let streamed = false;
      let inputTokens = 0;
      let outputTokens = 0;
      let cacheReadTokens = 0;
      let cacheWriteTokens = 0;
      // The attempt's latency, from the request leaving to its last event (the ledger's `latency_ms`).
      const startedAt = env.now().getTime();
      const latency = () => Math.max(0, env.now().getTime() - startedAt);
      try {
        yield {
          type: 'billing',
          modelId: candidate.modelId,
          reason: attempt.reason,
          accountLabel: attempt.row.label,
        };
        // The call's own effort (a session's, a ladder entry's) wins over the chain entry's.
        const effort = request.effort ?? candidate.effort;
        // A hop that says nothing for `firstWordMs` is given up on, as a timeout (./first-word.ts).
        const silence = new AbortController();
        const raw = provider.stream({
          model: model?.vendorModel ?? candidate.modelId,
          ...(request.system === undefined ? {} : { system: request.system }),
          messages: request.messages,
          maxOutputTokens:
            request.upToModelLimit === true && model !== undefined && model.maxOutputTokens > 0
              ? model.maxOutputTokens
              : request.maxOutputTokens,
          ...(request.tools === undefined ? {} : { tools: request.tools }),
          ...(request.toolChoice === undefined ? {} : { toolChoice: request.toolChoice }),
          ...(effort === undefined ? {} : { effort }),
          role: request.role,
          signal:
            request.firstWordMs === undefined ? request.signal : AbortSignal.any([request.signal, silence.signal]),
        });
        const events =
          request.firstWordMs === undefined
            ? raw
            : firstWordBound(raw, request.firstWordMs, model?.displayName ?? candidate.modelId, () => {
                silence.abort();
              });
        for await (const event of events) {
          // A local model's "starting" is a wait, not an answer: a call that then fails still goes down the chain.
          if (event.type !== 'status') streamed = true;
          if (event.type === 'usage') {
            inputTokens = event.inputTokens;
            outputTokens = event.outputTokens;
            cacheReadTokens = event.cacheReadTokens ?? 0;
            cacheWriteTokens = event.cacheWriteTokens ?? 0;
          }
          yield event;
        }
        hops.push(hop(candidate.modelId, candidate.tier, null, null, stamp(), attempt.row.id));
        const cost =
          model === undefined ? null : costOf(model, { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens });
        await insertLedgerRow(env.db, {
          ...base(),
          outcome: 'ok',
          accountId: ledgerAccountId(attempt.row),
          accountLabel: attempt.row.label,
          modelId: candidate.modelId,
          tier: candidate.tier,
          reason: attempt.reason,
          hops,
          // every input token the model read; the cached parts beside it
          inputTokens: inputTokens + cacheReadTokens + cacheWriteTokens,
          cacheReadTokens,
          cacheWriteTokens,
          latencyMs: latency(),
          outputTokens,
          costUsd: cost,
          costGap: cost === null ? `no price for ${candidate.modelId}` : null,
        });
        await syncBudgets(env, [attempt.row]);
        // It answered: whatever held it for billing is over (topped up).
        if (resuming === attempt.row.id) await liftBillingHold(env, attempt.row.id);
        yield { type: 'billed', modelId: candidate.modelId, tier: candidate.tier, hops: [...hops], costUsd: cost };
        return;
      } catch (error) {
        const failure = error instanceof ProviderError ? error : null;
        const spent =
          failure === null
            ? null
            : classify(
                {
                  ...(failure.evidence.status === undefined ? {} : { status: failure.evidence.status }),
                  ...(failure.evidence.headers === undefined ? {} : { headers: failure.evidence.headers }),
                  ...(failure.evidence.message === undefined ? {} : { message: failure.evidence.message }),
                },
                stamp(),
              );
        if (failure === null || request.signal.aborted) throw clean(error);
        if (streamed) {
          // Mid-step: nothing moves. The row says what happened; the caller sees the failure.
          hops.push(
            hop(candidate.modelId, candidate.tier, 'error', scrubShapes(failure.failure), stamp(), attempt.row.id),
          );
          await insertLedgerRow(env.db, {
            ...base(),
            outcome: 'failed',
            accountId: ledgerAccountId(attempt.row),
            accountLabel: attempt.row.label,
            modelId: candidate.modelId,
            tier: candidate.tier,
            reason: attempt.reason,
            hops,
            costGap: 'call failed mid-stream',
            errorCode: failure.failure,
            latencyMs: latency(),
            inputTokens: inputTokens + cacheReadTokens + cacheWriteTokens,
            cacheReadTokens,
            cacheWriteTokens,
            outputTokens,
            costUsd: null,
          });
          throw clean(error);
        }
        // A refused key (a 401, a 403 about the key) is checked with the vendor before it is benched: one cheap
        // `GET /models` with the same key. It answers: the refusal was a moment's (a gateway restarting), and the call
        // is tried once more on the same account. It refuses too: the key is held until its re-check passes.
        let keyDetail: string | null = null;
        if (spent?.reason === 'key-rejected') {
          const said = scrub(known, vendorWords(failure.evidence.status ?? null, failure.evidence.message ?? ''));
          if (!confirmRejections) keyDetail = null;
          else if (keyChecked.has(attempt.row.id)) keyDetail = `key-rejected again: ${said}`;
          else {
            keyChecked.add(attempt.row.id);
            const check = await probe({
              vendor: attempt.row.vendor,
              baseUrl: attempt.row.base_url,
              secret: opened.secret,
            });
            if (check.outcome === 'ok') {
              hops.push(
                hop(
                  candidate.modelId,
                  candidate.tier,
                  'error',
                  scrub(known, `key refused once (${said}); key check ${checkWords(check)}: tried again`),
                  stamp(),
                  attempt.row.id,
                ),
              );
              continue; // the same account again (it is not in `tried`): its key works
            }
            keyDetail = scrub(known, `key-rejected: ${said}; key check ${checkWords(check)}`);
          }
        }
        // The person's pick, rate limited: one more try on the same account after a short wait (its reset, at most
        // 10 s), before the account is marked limited and the pick's next account (never another model) is tried.
        if (strict && spent?.reason === 'rate-limit' && !rateRetried.has(attempt.row.id)) {
          rateRetried.add(attempt.row.id);
          const reset = spent.until === null ? Number.NaN : Date.parse(spent.until) - env.now().getTime();
          const wait = Number.isFinite(reset)
            ? Math.min(Math.max(reset, 0), PICK_RATE_RETRY_MAX_MS)
            : PICK_RATE_RETRY_DEFAULT_MS;
          hops.push(
            hop(
              candidate.modelId,
              candidate.tier,
              'rate-limit',
              `rate limited: tried again on the same account after ${String(Math.round(wait / 1000))} s`,
              stamp(),
              attempt.row.id,
            ),
          );
          await sleep(wait, request.signal);
          if (isAborted(request.signal)) throw clean(error);
          continue;
        }
        if (spent !== null) {
          const decision = decideRollover({
            spentAccountId: attempt.row.id,
            signal: spent,
            pools,
            accounts: refs,
            modelId: candidate.modelId,
            now: stamp(),
            tried,
            at: 'step-boundary',
            choose,
          });
          const until =
            spent.reason === 'key-rejected' && confirmRejections
              ? keyHoldUntil(attempt.row.base_url, env.now())
              : (spent.until ?? stamp());
          // A reviewer check never shuts its account for the others: its 429 is one busy moment (a re-index on the same
          // key), and the next model of its chain must still be tried on it within the check's own deadline.
          if (!(request.role === 'reviewer' && spent.reason === 'rate-limit'))
            await markLimited(env, attempt.row.id, until, spent.reason);
          tried.push(attempt.row.id);
          hops.push(
            hop(
              candidate.modelId,
              candidate.tier,
              spent.reason === 'rate-limit' ? 'rate-limit' : 'account-unavailable',
              keyDetail ?? spent.reason,
              stamp(),
              attempt.row.id,
            ),
          );
          if (decision.kind === 'park') {
            parked = true;
            if (decision.until !== null && (parkedUntil === null || decision.until < parkedUntil))
              parkedUntil = decision.until;
            parkedWhy = 'pool-used-up';
            break;
          }
          continue; // next account of the pool, same model, same tier
        }
        // Not an account problem: an outage or a timeout is the chain's business (the next same-tier model).
        hops.push(
          hop(
            candidate.modelId,
            candidate.tier,
            failure.failure === 'timeout' ? 'timeout' : 'error',
            scrubShapes(failure.failure),
            stamp(),
            attempt.row.id,
          ),
        );
        if (!failure.retryable) {
          await insertLedgerRow(env.db, {
            ...base(),
            outcome: 'failed',
            accountId: ledgerAccountId(attempt.row),
            accountLabel: attempt.row.label,
            modelId: candidate.modelId,
            tier: candidate.tier,
            reason: attempt.reason,
            hops,
            // The vendor's own words (already scrubbed, at most 300 characters), so a 400 says why (2026-12-03: it did
            // not, and a malformed request was guessed at from the turns).
            costGap:
              failure.evidence.message === undefined || failure.evidence.message === ''
                ? 'call refused by the vendor'
                : `call refused by the vendor: ${scrubShapes(failure.evidence.message)}`,
            errorCode: failure.failure,
            latencyMs: latency(),
            inputTokens: 0,
            outputTokens: 0,
            costUsd: null,
          });
          // A reviewer check never ends on one refused model (2026-11-25: a dead Sonnet key failed 6 of 6
          // reviews and every action became a person's card): the model is set aside for a while and the next
          // model of the reviewer chain answers.
          if (request.role !== 'reviewer') throw clean(error);
          markReviewerRouteDead(candidate.modelId, env.now().getTime());
          outage = error;
          break;
        }
        outage = error;
        break;
      }
    }
  }
  // Every model of the tier was passed over for its own spend limit: the work waits for the window (nothing was sent).
  if (spendSkipped !== null && !parked && outage === null) await refuseOnSpend({ ...spendSkipped, kind: 'stop' });
  const heldOnly = tripwireHeld && !parked && outage === null;
  await insertLedgerRow(env.db, {
    ...base(),
    outcome: 'parked',
    accountId: null,
    accountLabel: null,
    modelId: walk.candidates[0]?.modelId ?? null,
    tier: walk.tier,
    reason: null,
    hops,
    costGap: null,
    // an outage (the last error) when no account parked, else the parking's reason
    errorCode: heldOnly
      ? 'spend-tripwire'
      : outage !== null && !parked
        ? outage instanceof ProviderError
          ? outage.failure
          : 'error'
        : parkedWhy,
    inputTokens: 0,
    outputTokens: 0,
    costUsd: null,
  });
  // Every model was a billed one the tripwire holds: the work waits for an admin's resume (nothing was sent).
  if (heldOnly) throw new TripwireHeldError();
  if (outage !== null && !parked) throw clean(outage);
  // An outage on one model and parked accounts on the rest: both are said, the outage first.
  const unreachable = outage === null ? '' : `${clean(outage).message}; `;
  // Why each model was passed over (a refused key, a limit), so the caller can say it in plain words.
  const because = hops
    .filter((entry) => entry.trigger !== null && entry.detail !== null && entry.detail !== 'no-account')
    .map((entry) => `${entry.modelId}: ${entry.detail ?? ''}`)
    .slice(0, 6);
  const tail = because.length === 0 ? '' : ` (${because.join('; ')})`;
  throw new ParkedError(
    parkedWhy,
    parkedUntil,
    parkedUntil === null
      ? `${unreachable}No account can pay for this work${tail}.`
      : `${unreachable}Every ${unreachable === '' ? '' : 'other '}account for this work is at its limit until ${
          parkedUntil
        }${tail}.`,
  );
}

async function providerOf(
  vault: CredentialVault,
  make: typeof providerForAccount,
  row: AccountRow,
  known: SecretRegistry,
): Promise<{ readonly provider: ModelProvider | null; readonly secret: Secret | null }> {
  const secret = await vault.get(refOfAccount(row.id));
  if (secret !== null) known.add(secret.reveal());
  return {
    // Awaited: a proof's stand-in vendor answers a promise (the real one answers at once).
    provider: await Promise.resolve(
      make({ vendor: row.vendor, secret, ...(row.base_url === null ? {} : { baseUrl: row.base_url }) }),
    ),
    secret,
  };
}

/**
 * The cheapest Fast model a downgraded call can move to: priced, payable, and able to do what the call needs (tools,
 * images). Null when none is (the call then stops: a downgrade never runs on a model that cannot serve it).
 */
export function cheapestFast(
  catalogue: Catalogue,
  needs: readonly Capability[],
  payable: (modelId: string) => boolean,
): string | null {
  let best: { readonly id: string; readonly price: number } | null = null;
  for (const entry of catalogue.values()) {
    if (entry.tier !== 'fast' || entry.price === null || !payable(entry.id)) continue;
    // An embedding, rerank or decision model answers no chat: never a downgrade's model.
    if (isServiceModel(entry) || entry.capabilities.includes('decision')) continue;
    if (!needs.every((need) => entry.capabilities.includes(need))) continue;
    const price = costOf(entry, { inputTokens: 1_000_000, outputTokens: 1_000_000 }) ?? Number.POSITIVE_INFINITY;
    if (best === null || price < best.price) best = { id: entry.id, price };
  }
  return best?.id ?? null;
}

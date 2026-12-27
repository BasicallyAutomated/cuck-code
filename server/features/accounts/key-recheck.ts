/**
 * A refused key is held only while its vendor still refuses it (apphost, 2026-11-25: a blind hour per refusal kept a
 * working key out all day). Three ways it comes back, each by asking the vendor (./key-check.ts):
 *
 *  - the re-check: every minute, each held key that is due is asked again (2 minutes for a local or LAN server, 15 for
 *    a hosted vendor). It answers: the hold is lifted. It still refuses (or cannot be reached): the hold is moved to the
 *    next check, so it never lapses on its own and never stays a blind hour;
 *  - at start, every held key is asked at once (a boot repair: a key benched before this code shipped, or while the
 *    engine was down, comes back as soon as it works);
 *  - "Check now" on Settings › AI accounts asks it on the person's word, and a new key (`PATCH … { secret }`) lifts a
 *    key hold at once (./service.ts).
 *
 * Only `key-rejected` holds are asked: a key that works says nothing about a rate limit or a reached budget.
 *
 * A billing hold ("out of credit") is not asked: `GET /models` answers without credit, so it proves nothing, and a real
 * call to prove credit would be billed. It is short instead (two minutes, then the next call is the check), a Retry
 * tries it once (./billing.ts › `personsWord`), and "Check now" (the reply's Resume account) lifts it on the person's
 * word: the next call asks the vendor, and a fresh refusal holds it again. At start, a billing hold longer than that
 * (an hour, from before) is cut to it.
 */
import { DEFAULT_BILLING_LIMIT_SECONDS } from '@cuckcode/model-routing';
import type { AiAccountKeyCheck } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { notFound } from '../../core/errors.ts';
import { sealingKey } from './context.ts';
import { clearEnvLimit, envAccountRowsFor, isEnvAccountId, markEnvLimited } from './env-accounts.ts';
import {
  KEY_HOLD_GRACE_MS,
  keyHoldUntil,
  keyRecheckMs,
  probeAccountKey,
  type KeyCheck,
  type KeyProbe,
} from './key-check.ts';
import { isBillingHold, liftBillingHold } from './billing.ts';
import { accountsDb, statusOf, type AccountRow } from './repo.ts';
import { accountFor, listAccounts, requireMayManage, vaultOf, type AccountsEnv, type Actor } from './service.ts';
import { refOfAccount } from './vault.ts';

/** How often the re-check looks for held keys that are due. */
export const RECHECK_TICK_MS = 60_000;

const isKeyHold = (row: AccountRow, now: Date): boolean => {
  const status = statusOf(row, now);
  return row.kind === 'api-key' && status.kind === 'limited' && status.reason === 'key-rejected';
};

/** Asks the vendor about one account's key and lifts or extends its hold. Never throws. */
export async function recheckKey(
  env: AccountsEnv,
  row: AccountRow,
  probe: KeyProbe = probeAccountKey,
): Promise<{ readonly check: KeyCheck; readonly cleared: boolean }> {
  let check: KeyCheck;
  try {
    const secret = await vaultOf(env, accountsDb(env.db), row.org_id).get(refOfAccount(row.id));
    check = await probe({ vendor: row.vendor, baseUrl: row.base_url, secret });
  } catch {
    check = { outcome: 'unknown', status: null, detail: 'the key could not be opened' };
  }
  const now = env.now();
  const held = isKeyHold(row, now);
  if (check.outcome === 'ok') {
    if (held) await liftHold(env, row.id);
    return { check, cleared: held };
  }
  // Still refused, or no answer: the hold moves to the next check (it never lapses between two).
  if (held) await extendHold(env, row, new Date(keyHoldUntil(row.base_url, now)));
  return { check, cleared: false };
}

/** Lifts a key hold: the account is active again (nothing else about its limits is touched). */
export async function liftHold(env: AccountsEnv, accountId: string): Promise<void> {
  if (isEnvAccountId(accountId)) {
    clearEnvLimit(env.key, accountId);
    return;
  }
  await accountsDb(env.db)
    .updateTable('ai_accounts')
    .set({ status: 'active', limited_until: null, limited_reason: null })
    .where('id', '=', accountId)
    .where('status', '=', 'limited')
    .where('limited_reason', '=', 'key-rejected')
    .execute();
}

async function extendHold(env: AccountsEnv, row: AccountRow, until: Date): Promise<void> {
  if (isEnvAccountId(row.id)) {
    markEnvLimited(env.key, row.id, until, 'key-rejected', row.last_limit_at ?? env.now());
    return;
  }
  // `last_limit_at` stays: "since" is when the key was first refused, not the last check.
  await accountsDb(env.db)
    .updateTable('ai_accounts')
    .set({ limited_until: until, last_limit_until: until })
    .where('id', '=', row.id)
    .where('status', '=', 'limited')
    .where('limited_reason', '=', 'key-rejected')
    .execute();
}

/** Every held key, stored or from the environment. */
async function heldKeys(env: AccountsEnv): Promise<readonly AccountRow[]> {
  const now = env.now();
  const stored = await accountsDb(env.db)
    .selectFrom('ai_accounts')
    .selectAll()
    .where('status', '=', 'limited')
    .where('limited_reason', '=', 'key-rejected')
    .where('kind', '=', 'api-key')
    .execute();
  return [...stored, ...envAccountRowsFor(env.key)].filter((row) => isKeyHold(row, now));
}

/**
 * One pass: asks every held key that is due (`all`: every one, the boot repair). `lastAsked` remembers, per account,
 * when it was last asked in this process. Returns the ids whose hold was lifted.
 */
export async function recheckHeldKeys(
  env: AccountsEnv,
  options: { readonly all?: boolean; readonly probe?: KeyProbe; readonly lastAsked?: Map<string, number> } = {},
): Promise<readonly string[]> {
  const lastAsked = options.lastAsked ?? new Map<string, number>();
  const now = env.now().getTime();
  const lifted: string[] = [];
  for (const row of await heldKeys(env)) {
    const since = lastAsked.get(row.id) ?? row.last_limit_at?.getTime() ?? 0;
    // Due a little early rather than late: the hold's own end is one check plus the grace.
    if (options.all !== true && now - since < keyRecheckMs(row.base_url) - KEY_HOLD_GRACE_MS / 2) continue;
    lastAsked.set(row.id, now);
    const { cleared } = await recheckKey(env, row, options.probe);
    if (cleared) lifted.push(row.id);
  }
  return lifted;
}

/** "Check now" (`POST /v1/ai-accounts/:accountId/key-check`): asks the vendor and lifts a key hold when it answers. */
export async function checkAccountKey(
  env: AccountsEnv,
  actor: Actor,
  accountId: string,
  probe: KeyProbe = probeAccountKey,
): Promise<AiAccountKeyCheck> {
  const db = accountsDb(env.db);
  const row = await accountFor(db, accountId, actor, env);
  requireMayManage(row, actor);
  if (row.kind !== 'api-key' || row.status === 'revoked') throw notFound('No key to check on this account.');
  // A billing hold ends on the person's word (see the top): the next call asks the vendor.
  const billing = isBillingHold(row, env.now());
  if (billing) await liftBillingHold(env, row.id);
  const recheck = await recheckKey(env, row, probe);
  const { check } = recheck;
  const cleared = recheck.cleared || billing;
  const account = (await listAccounts(env, actor)).accounts.find((entry) => entry.id === accountId);
  if (account === undefined) throw notFound('No such AI account.');
  return {
    account,
    check: { outcome: check.outcome, status: check.status, detail: check.detail, at: env.now().toISOString() },
    cleared,
  };
}

/** Cuts every billing hold longer than the default (an hour, from before it was two minutes) to the default. */
export async function shortenBillingHolds(env: AccountsEnv): Promise<void> {
  const until = new Date(env.now().getTime() + DEFAULT_BILLING_LIMIT_SECONDS * 1000);
  const db = accountsDb(env.db);
  const held = await db
    .selectFrom('ai_accounts')
    .select(['id', 'limited_until'])
    .where('status', '=', 'limited')
    .where('limited_reason', '=', 'billing')
    .execute();
  for (const row of held) {
    if (row.limited_until === null || row.limited_until <= until) continue;
    await db
      .updateTable('ai_accounts')
      .set({ limited_until: until, last_limit_until: until })
      .where('id', '=', row.id)
      .execute();
  }
}

/** The boot repair and the minute's tick (the module's `http` hook starts it, ./module.ts). */
export function startKeyRecheck(services: AppServices, probe?: KeyProbe): { stop(): void; ready: Promise<void> } {
  const env: AccountsEnv = { db: services.db, key: sealingKey(services), now: services.now };
  const lastAsked = new Map<string, number>();
  const pass = async (all: boolean) => {
    try {
      const lifted = await recheckHeldKeys(env, { all, lastAsked, ...(probe === undefined ? {} : { probe }) });
      if (lifted.length > 0) services.log.info({ accounts: lifted.length }, 'accounts: a refused key works again');
    } catch (error) {
      services.log.warn({ err: error }, 'accounts: could not re-check the refused keys');
    }
  };
  const ready = shortenBillingHolds(env)
    .catch((error: unknown) => {
      services.log.warn({ err: error }, 'accounts: could not shorten the billing holds');
    })
    .then(() => pass(true));
  const tick = setInterval(() => void pass(false), RECHECK_TICK_MS);
  tick.unref();
  return {
    stop: () => {
      clearInterval(tick);
    },
    ready,
  };
}

/**
 * A vendor's key for a call that is not a model chat (A5.40: knowledge's reranker and embedder). The billing router
 * (./billing.ts) chooses an account for a CHAT through pools and chains; a rerank or an embedding names its vendor and
 * just needs that vendor's key, from the accounts the person can already use:
 *
 *   1. an AI account the person may use, saved in the vault (theirs, or the organisation's that no rule closes);
 *   2. the environment's account for that vendor (`FIREWORKS_API_KEY` held in memory: ./env-accounts.ts, id e002).
 *
 * Only an API-key account of that vendor, active now, pointed at the vendor's own API (a key aimed at a proxy or a
 * stand-in is not assumed to serve reranking), is chosen. The key is opened for this call and never returned to a
 * client, logged or stored: callers pass `apiKey.reveal()` to the vendor's adapter only.
 */
import { accountServes } from '@cuckcode/model-routing';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { Secret } from '../../core/secrets/index.ts';
import { sealingKey } from './context.ts';
import { isEnvAccountId } from './env-accounts.ts';
import { accountsDb, statusOf, toAccountRef, type AccountRow } from './repo.ts';
import { usableAccounts, vaultOf, type Actor } from './service.ts';
import { refOfAccount } from './vault.ts';

export type KeyedVendor = 'fireworks';

/** Each vendor's own API base (a stored account with no base uses it). */
export const VENDOR_API_BASES: Readonly<Record<KeyedVendor, string>> = {
  fireworks: 'https://api.fireworks.ai/inference/v1',
};

export interface VendorKey {
  readonly apiKey: Secret;
  readonly baseUrl: string;
  /** The `ai_accounts` id; null for the environment's account (the ledger names it by label: there is no row). */
  readonly accountId: string | null;
  readonly accountLabel: string;
  /** Where the key came from, for the status line ("from the Fireworks account"). */
  readonly source: 'account' | 'environment-account';
}

/** The first usable account's key for `vendor`, or null when the person holds none. */
export async function vendorKeyFor(
  services: AppServices,
  db: Kysely<CoreTables>,
  actor: Actor,
  vendor: KeyedVendor,
): Promise<VendorKey | null> {
  const env = { db, key: sealingKey(services), now: services.now };
  const official = VENDOR_API_BASES[vendor];
  const now = services.now();
  const rows = (await usableAccounts(env, actor)).filter(
    (row) =>
      row.vendor === vendor &&
      row.kind === 'api-key' &&
      statusOf(row, now).kind === 'active' &&
      (row.base_url === null || row.base_url.replace(/\/+$/, '') === official),
  );
  // Saved accounts first (usableAccounts lists them before the environment's): a key the person saved is the one
  // they meant this app to use.
  const vault = vaultOf(env, accountsDb(db), actor.orgId);
  for (const row of rows) {
    const secret = await vault.get(refOfAccount(row.id));
    if (secret === null || secret.reveal().trim() === '') continue;
    const fromEnv = isEnvAccountId(row.id);
    return {
      apiKey: secret,
      baseUrl: official,
      accountId: fromEnv ? null : row.id,
      accountLabel: row.label,
      source: fromEnv ? 'environment-account' : 'account',
    };
  }
  return null;
}

/** The API base an account of each vendor calls when it names none (an OpenAI-compatible key is OpenAI's own). */
const DEFAULT_BASES: Partial<Record<AccountRow['vendor'], string>> = {
  fireworks: VENDOR_API_BASES.fireworks,
  'openai-compatible': 'https://api.openai.com/v1',
};

/**
 * The key of the first usable account that serves `modelId` (its `serves` names it, or, with none named, it is of the
 * model's vendor: `accountServes`), for the Embedder's and Reranker's picked model (Lab › Models). The same accounts
 * a chat may bill: the person's own and the organisation's that no rule closes, active now, API-key accounts only.
 * A server of the person's own network may hold no key (`keyless`); any other account without one is skipped.
 */
export async function accountKeyForModel(
  services: AppServices,
  db: Kysely<CoreTables>,
  actor: Actor,
  modelId: string,
  selfHosted: (url: string) => boolean,
): Promise<(VendorKey & { readonly keyless: boolean }) | null> {
  const env = { db, key: sealingKey(services), now: services.now };
  const now = services.now();
  const usable = (await usableAccounts(env, actor)).filter(
    (row) =>
      row.kind === 'api-key' && statusOf(row, now).kind === 'active' && accountServes(toAccountRef(row, now), modelId),
  );
  // An account that names the model in its `serves` goes first: an OpenAI key serves every `openai/*` id by its
  // vendor alone, and would otherwise be asked for the person's own gateway's `openai/qwen3-embedding-8b` (a 404).
  const names = (row: AccountRow): boolean => toAccountRef(row, now).serves.includes(modelId);
  const rows = [...usable.filter(names), ...usable.filter((row) => !names(row))];
  const vault = vaultOf(env, accountsDb(db), actor.orgId);
  for (const row of rows) {
    const baseUrl = (row.base_url ?? DEFAULT_BASES[row.vendor] ?? '').replace(/\/+$/, '');
    if (baseUrl === '') continue;
    const secret = await vault.get(refOfAccount(row.id));
    const keyless = secret === null || secret.reveal().trim() === '';
    if (keyless && !selfHosted(baseUrl)) continue;
    const fromEnv = isEnvAccountId(row.id);
    return {
      apiKey: secret ?? new Secret(''),
      baseUrl,
      accountId: fromEnv ? null : row.id,
      accountLabel: row.label,
      source: fromEnv ? 'environment-account' : 'account',
      keyless,
    };
  }
  return null;
}

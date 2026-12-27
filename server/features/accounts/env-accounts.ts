/**
 * Keys from the environment (local mode; ledger A4h.3 as changed 2026-11-17: "a key from the environment is held in
 * memory; a key saved in the vault persists"). When the local engine starts with `ANTHROPIC_API_KEY`,
 * `FIREWORKS_API_KEY` or `OPENAI_API_KEY` set, each becomes an AI account the person can see and put in a pool, held
 * in THIS process only: never a row in `ai_accounts`, never sealed into `ai_account_secrets`. The next launch without
 * the variable has no such account (a pool that named it then has nothing there to pay, so the work parks, honestly).
 *
 *  - Each vendor's account has a FIXED id (`ENV_ACCOUNT_IDS`), so a pool that names it pays again on a launch that
 *    has the variable again, and nothing about the key itself is in the id.
 *  - The accounts ride on the configuration's sealing key (`sealingKey(services)`, ./context.ts): the one value every
 *    builder of an `AccountsEnv` already passes, so a session's billing sees the same accounts as the screens.
 *  - A ledger row paid by one names it by label with no account id (the ledger's account column references
 *    `ai_accounts`, and there is no row to reference); see ./billing.ts.
 *  - Every engine has them, a served one included (the separate server mode that kept its keys apart is archived,
 *    server/core/db/identity.ts): a served engine started with `ANTHROPIC_API_KEY` has an Anthropic account here, and
 *    the default chains are built from exactly these accounts (server/features/models/defaults.ts).
 */
import { LOCAL_USER_ID } from '../auth/local.ts';
import { Secret, type CredentialVault } from '../../core/secrets/index.ts';
import type { AccountRow } from './repo.ts';

export type EnvVendor = 'anthropic' | 'fireworks' | 'openai-compatible';

/** The fixed ids of the environment's accounts, one per vendor. */
export const ENV_ACCOUNT_IDS: Readonly<Record<EnvVendor, string>> = {
  anthropic: '00000000-0000-4000-8000-00000000e001',
  fireworks: '00000000-0000-4000-8000-00000000e002',
  'openai-compatible': '00000000-0000-4000-8000-00000000e003',
};

const LABELS: Readonly<Record<EnvVendor, string>> = {
  anthropic: 'Anthropic key from the environment',
  fireworks: 'Fireworks key from the environment',
  'openai-compatible': 'OpenAI key from the environment',
};

const ENV_IDS = new Set<string>(Object.values(ENV_ACCOUNT_IDS));

/** Whether an account id is one of the environment's (held in memory, no row). */
export const isEnvAccountId = (accountId: string): boolean => ENV_IDS.has(accountId);

/** The configuration the environment's keys are read from. */
export interface EnvKeyConfig {
  readonly ANTHROPIC_API_KEY?: string | undefined;
  readonly ANTHROPIC_BASE_URL?: string | undefined;
  readonly FIREWORKS_API_KEY?: string | undefined;
  readonly FIREWORKS_BASE_URL?: string | undefined;
  readonly OPENAI_API_KEY?: string | undefined;
  readonly OPENAI_BASE_URL?: string | undefined;
}

export interface EnvAccount {
  readonly row: AccountRow;
  readonly secret: Secret;
}

/** The environment's accounts for a configuration (none without a key). */
export function envAccountsOf(config: EnvKeyConfig, orgId: string, at: Date): readonly EnvAccount[] {
  const found: [EnvVendor, string | undefined, string | undefined][] = [
    ['anthropic', config.ANTHROPIC_API_KEY, config.ANTHROPIC_BASE_URL],
    ['fireworks', config.FIREWORKS_API_KEY, config.FIREWORKS_BASE_URL],
    ['openai-compatible', config.OPENAI_API_KEY, config.OPENAI_BASE_URL],
  ];
  return found.flatMap(([vendor, key, baseUrl]) => {
    const value = key?.trim() ?? '';
    if (value === '') return [];
    const row: AccountRow = {
      id: ENV_ACCOUNT_IDS[vendor],
      org_id: orgId,
      owner_user_id: LOCAL_USER_ID,
      scope: 'person',
      label: LABELS[vendor],
      kind: 'api-key',
      vendor,
      base_url: baseUrl === undefined || baseUrl === '' ? null : baseUrl.replace(/\/+$/, ''),
      serves: [],
      status: 'active',
      limited_until: null,
      limited_reason: null,
      last_limit_at: null,
      last_limit_reason: null,
      last_limit_until: null,
      budget_limit: null,
      budget_window: null,
      created_at: at,
    };
    return [{ row, secret: new Secret(value) }];
  });
}

/** The environment's accounts each sealing key carries (./context.ts `sealingKey` registers them). */
const byKey = new WeakMap<Buffer, readonly EnvAccount[]>();

export function registerEnvAccounts(key: Buffer, accounts: readonly EnvAccount[]): void {
  byKey.set(key, accounts);
}

/** The environment's accounts that come with this sealing key (none for a key nothing registered). */
export const envAccountsFor = (key: Buffer): readonly EnvAccount[] => byKey.get(key) ?? [];

/**
 * The vault the billing router and the screens read through: an environment account's key from memory, every other
 * from the sealed store. An environment key cannot be written, replaced or removed (it is the environment's).
 */
export class LayeredVault implements CredentialVault {
  readonly #memory: ReadonlyMap<string, Secret>;
  readonly #hints: ReadonlyMap<string, string>;
  readonly #sealed: CredentialVault & {
    hints(accountIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  };

  constructor(
    accounts: readonly EnvAccount[],
    sealed: CredentialVault & { hints(accountIds: readonly string[]): Promise<ReadonlyMap<string, string>> },
    refOf: (accountId: string) => string,
  ) {
    this.#memory = new Map(accounts.map((account) => [refOf(account.row.id), account.secret]));
    this.#sealed = sealed;
    this.#hints = new Map(accounts.map((account) => [account.row.id, account.secret.hint]));
  }

  put(ref: string, secret: Secret): Promise<void> {
    if (this.#memory.has(ref)) return Promise.reject(new Error('an environment key is not stored'));
    return this.#sealed.put(ref, secret);
  }

  get(ref: string): Promise<Secret | null> {
    const held = this.#memory.get(ref);
    return held === undefined ? this.#sealed.get(ref) : Promise.resolve(held);
  }

  delete(ref: string): Promise<void> {
    if (this.#memory.has(ref)) return Promise.reject(new Error('an environment key is not stored'));
    return this.#sealed.delete(ref);
  }

  has(ref: string): Promise<boolean> {
    return this.#memory.has(ref) ? Promise.resolve(true) : this.#sealed.has(ref);
  }

  async hints(accountIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const sealed = await this.#sealed.hints(accountIds.filter((id) => !this.#hints.has(id)));
    const out = new Map(sealed);
    for (const id of accountIds) {
      const hint = this.#hints.get(id);
      if (hint !== undefined) out.set(id, hint);
    }
    return out;
  }
}

/**
 * The limits an environment account hit (L.4's remains): a 429, a billing refusal or a usage limit marks it limited
 * until its reset, exactly as a stored account's row is marked (./billing.ts › `markLimited`), but here, in THIS
 * process, beside the key it is about: the key itself is held only in memory, so its limit is too (a relaunch without
 * the variable has neither). Kept per sealing key, as the accounts are.
 */
type LimitColumns = Pick<
  AccountRow,
  'status' | 'limited_until' | 'limited_reason' | 'last_limit_at' | 'last_limit_reason' | 'last_limit_until'
>;
const limitsByKey = new WeakMap<Buffer, Map<string, LimitColumns>>();

/** Marks an environment account limited until `until` (no-op for an id that is not the environment's). */
export function markEnvLimited(
  key: Buffer,
  accountId: string,
  until: Date,
  reason: NonNullable<AccountRow['limited_reason']>,
  at: Date,
): void {
  if (!isEnvAccountId(accountId)) return;
  let limits = limitsByKey.get(key);
  if (limits === undefined) {
    limits = new Map();
    limitsByKey.set(key, limits);
  }
  limits.set(accountId, {
    status: 'limited',
    limited_until: until,
    limited_reason: reason,
    last_limit_at: at,
    last_limit_reason: reason,
    last_limit_until: until,
  });
}

/**
 * The environment's accounts as rows, each with the limit it last hit in this process (`statusOf` reads a limit
 * whose time has passed as active again, so an account comes back by itself; the last limit stays for the meter).
 */
export function envAccountRowsFor(key: Buffer): readonly AccountRow[] {
  const limits = limitsByKey.get(key);
  return envAccountsFor(key).map((account) => {
    const limit = limits?.get(account.row.id);
    return limit === undefined ? account.row : { ...account.row, ...limit };
  });
}

/**
 * Which environment account paid for a ledger row, or null. Such a row has no `account_id` (the column references
 * `ai_accounts`, where an environment account has no row), so the payer is read from the row's hops: the answering
 * hop (no trigger) names the account the router used. Only an answered row has a payer.
 */
export function envPayerOf(row: {
  readonly account_id: string | null;
  readonly outcome: string;
  readonly hops: unknown;
}): string | null {
  if (row.account_id !== null || row.outcome !== 'ok') return null;
  const hops: unknown = typeof row.hops === 'string' ? JSON.parse(row.hops) : row.hops;
  if (!Array.isArray(hops)) return null;
  for (let index = hops.length - 1; index >= 0; index -= 1) {
    const entry: unknown = hops[index];
    if (typeof entry !== 'object' || entry === null) continue;
    const { trigger, accountId } = entry as { readonly trigger?: unknown; readonly accountId?: unknown };
    if (trigger !== null) continue;
    return typeof accountId === 'string' && isEnvAccountId(accountId) ? accountId : null;
  }
  return null;
}

/** Forgets an environment account's limit in this process (its key check passed again: ./key-recheck.ts). */
export function clearEnvLimit(key: Buffer, accountId: string): void {
  limitsByKey.get(key)?.delete(accountId);
}

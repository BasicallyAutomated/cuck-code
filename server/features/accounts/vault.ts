/**
 * The server's credential vault: AI-account keys sealed in `ai_account_secrets` (AES-256-GCM, a key derived from
 * CREDENTIAL_KEY or SERVER_SECRET; server/core/secrets/seal.ts). This file is the ONLY reader or writer of that table.
 *
 *  - The AAD of a sealed value is `<org>/<ref>`: a ciphertext copied onto another account's row, or another
 *    organisation's, cannot be opened.
 *  - Row-level security applies (the handle is the request's tenant transaction), so a person's key is invisible to
 *    anyone else even to this code.
 *  - `get` returns a `Secret` (never a string) and `list` does not exist: nothing can enumerate values.
 */
import { open, seal, Secret, SealError, type CredentialVault } from '../../core/secrets/index.ts';
import type { AccountsDb } from './repo.ts';

export const ACCOUNT_REF_PREFIX = 'ai-account/';
export const refOfAccount = (accountId: string): string => `${ACCOUNT_REF_PREFIX}${accountId}`;

function accountIdOf(ref: string): string {
  if (!ref.startsWith(ACCOUNT_REF_PREFIX)) throw new SealError('not an AI-account credential reference');
  return ref.slice(ACCOUNT_REF_PREFIX.length);
}

export class PgVault implements CredentialVault {
  readonly #db: AccountsDb;
  readonly #orgId: string;
  readonly #key: Buffer;
  readonly #now: () => Date;
  readonly #seal: typeof seal;

  constructor(db: AccountsDb, orgId: string, key: Buffer, now: () => Date, sealer: typeof seal = seal) {
    this.#seal = sealer;
    this.#db = db;
    this.#orgId = orgId;
    this.#key = key;
    this.#now = now;
  }

  #aad(ref: string): string {
    return `${this.#orgId}/${ref}`;
  }

  async put(ref: string, secret: Secret): Promise<void> {
    const accountId = accountIdOf(ref);
    const sealed = this.#seal(this.#key, this.#aad(ref), secret.reveal());
    await this.#db
      .insertInto('ai_account_secrets')
      .values({ account_id: accountId, org_id: this.#orgId, sealed, hint: secret.hint, updated_at: this.#now() })
      .onConflict((conflict) =>
        conflict.column('account_id').doUpdateSet({ sealed, hint: secret.hint, updated_at: this.#now() }),
      )
      .execute();
  }

  async get(ref: string): Promise<Secret | null> {
    const row = await this.#db
      .selectFrom('ai_account_secrets')
      .select('sealed')
      .where('account_id', '=', accountIdOf(ref))
      .executeTakeFirst();
    return row === undefined ? null : new Secret(open(this.#key, this.#aad(ref), row.sealed));
  }

  async delete(ref: string): Promise<void> {
    await this.#db.deleteFrom('ai_account_secrets').where('account_id', '=', accountIdOf(ref)).execute();
  }

  async has(ref: string): Promise<boolean> {
    const row = await this.#db
      .selectFrom('ai_account_secrets')
      .select('account_id')
      .where('account_id', '=', accountIdOf(ref))
      .executeTakeFirst();
    return row !== undefined;
  }

  /** The hints stored beside the sealed values (`4f2a`), for lists: a hint is not the secret. */
  async hints(accountIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    if (accountIds.length === 0) return new Map();
    const rows = await this.#db
      .selectFrom('ai_account_secrets')
      .select(['account_id', 'hint'])
      .where('account_id', 'in', [...accountIds])
      .execute();
    return new Map(rows.map((row) => [row.account_id, row.hint]));
  }
}

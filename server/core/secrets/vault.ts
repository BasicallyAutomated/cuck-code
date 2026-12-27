/**
 * The credential vault port. A vault stores a secret under a reference (`ai-account/<id>`) and gives it back as a
 * `Secret`; listing never returns values. Implementations: the server's the old hosted database-sealed store
 * (server/features/accounts/vault.ts, over ./seal.ts), the local file and keychain vaults (./local-vault.ts), and
 * `MemoryVault` for tests. A3.14 (secrets by reference for sandboxes) may later sit on the same port.
 */
import { Secret } from './secret.ts';

export interface CredentialVault {
  /** Stores (or replaces) the secret under `ref`. */
  put(ref: string, secret: Secret): Promise<void>;
  /** The secret, or null when none is stored. A value that cannot be opened throws `SealError`, never null. */
  get(ref: string): Promise<Secret | null>;
  delete(ref: string): Promise<void>;
  has(ref: string): Promise<boolean>;
}

export class MemoryVault implements CredentialVault {
  readonly #items = new Map<string, string>();
  put(ref: string, secret: Secret): Promise<void> {
    this.#items.set(ref, secret.reveal());
    return Promise.resolve();
  }
  get(ref: string): Promise<Secret | null> {
    const value = this.#items.get(ref);
    return Promise.resolve(value === undefined ? null : new Secret(value));
  }
  delete(ref: string): Promise<void> {
    this.#items.delete(ref);
    return Promise.resolve();
  }
  has(ref: string): Promise<boolean> {
    return Promise.resolve(this.#items.has(ref));
  }
}

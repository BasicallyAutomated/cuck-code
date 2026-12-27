/**
 * Keys held in memory (A2.2, DESIGN § … keeps running › 1: "vendor keys reach it over a sealed internal channel and
 * are held only in memory, so a running session can still call its model while the hub restarts").
 *
 * A read-through vault over the hub's: a key the engine has opened once stays in this process's memory (sealed in a
 * `Secret`, never logged, never on disk), so `billedStream` keeps working while the hub's database is unreachable.
 * Writes are refused: the engine never stores a key. `forget` drops one (an account revoked), `clear` all of them
 * (a drain, shutdown). A key the hub no longer holds is dropped on the next successful read.
 */
import type { CredentialVault, Secret } from '../../core/secrets/index.ts';

export interface HeldKeys extends CredentialVault {
  /** Refs held right now (for the engine's status page: refs only, never values). */
  held(): readonly string[];
  forget(ref: string): void;
  clear(): void;
}

export function heldKeys(source: CredentialVault): HeldKeys {
  const memory = new Map<string, Secret>();
  return {
    put: () => Promise.reject(new Error('the engine holds keys in memory only; it never stores one')),
    delete(ref) {
      memory.delete(ref);
      return Promise.resolve();
    },
    async get(ref) {
      try {
        const fresh = await source.get(ref);
        if (fresh === null) memory.delete(ref);
        else memory.set(ref, fresh);
        return fresh;
      } catch (error) {
        // The hub is unreachable: the key opened earlier still serves. A key never opened cannot be invented.
        const held = memory.get(ref);
        if (held !== undefined) return held;
        throw error;
      }
    },
    async has(ref) {
      return memory.has(ref) || (await source.has(ref).catch(() => false));
    },
    held: () => [...memory.keys()],
    forget: (ref) => {
      memory.delete(ref);
    },
    clear: () => {
      memory.clear();
    },
  };
}

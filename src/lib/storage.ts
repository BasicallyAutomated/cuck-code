/**
 * Device-local storage that never throws. `localStorage` can be missing (workers, some embedded
 * webviews), throw on mere access (blocked site data / sandboxed iframes: SecurityError), throw on write
 * (quota, Safari private mode on old engines), or hold anything at all (older app versions, manual
 * edits). Every read therefore goes through try/catch + validation and falls back to a default.
 *
 * Keys come from config/storage-keys.ts (brand-neutral and versioned). Each key uses exactly ONE of the
 * two storage formats, and that format decides how it is versioned:
 *  - Raw strings (`storageGet` / `storageSet`) for values read outside the app's JS, above all the theme key,
 *    which the pre-paint theme-boot script reads as a bare value ('dark') or a JSON string ('"dark"'). It
 *    cannot read a `{v, data}` envelope, so a theme written with `writeVersioned` would be ignored at boot
 *    and the wrong theme would flash. A raw key is versioned by its '.vN' suffix: bump the suffix when its
 *    format changes (old values are then simply abandoned).
 *  - Versioned JSON (`readVersioned` / `writeVersioned`) for structured values the app alone reads. Such a
 *    key is versioned by the envelope's `v`, with `migrate` upgrading older data in place; keep its key
 *    suffix fixed, or the data would be orphaned instead of migrated.
 */

/** Same shape as PlatformStorage, plus a success flag on writes. */
export interface SafeStorage {
  get(key: string): string | null;
  /** Returns false when the write failed (quota, blocked storage); never throws. */
  set(key: string, value: string): boolean;
  remove(key: string): void;
}

/** The subset of the Web Storage API this module needs (lets tests and adapters inject a backend). */
export interface StorageBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultBackend(): StorageBackend | null {
  // Property access itself throws when site data is blocked, so it lives inside the caller's try.
  return (globalThis as { readonly localStorage?: StorageBackend }).localStorage ?? null;
}

/** Wraps a backend (resolved lazily on every call, so storage that appears or disappears is handled). */
export function createSafeStorage(resolveBackend: () => StorageBackend | null = defaultBackend): SafeStorage {
  return {
    get(key) {
      try {
        return resolveBackend()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        const backend = resolveBackend();
        if (!backend) return false;
        backend.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    },
    remove(key) {
      try {
        resolveBackend()?.removeItem(key);
      } catch {
        // Nothing to do: storage is unavailable, so there is nothing stored either.
      }
    },
  };
}

/** `localStorage`, made safe. */
export const safeLocalStorage: SafeStorage = createSafeStorage();

/** `sessionStorage` (this tab, until it closes), made safe the same way: pass it as `storage` to the helpers. */
export const safeSessionStorage: SafeStorage = createSafeStorage(
  () => (globalThis as { readonly sessionStorage?: StorageBackend }).sessionStorage ?? null,
);

export const storageGet = (key: string): string | null => safeLocalStorage.get(key);
export const storageSet = (key: string, value: string): boolean => safeLocalStorage.set(key, value);
export const storageRemove = (key: string): void => {
  safeLocalStorage.remove(key);
};

/** On-disk shape of a versioned value. */
interface VersionedEnvelope {
  readonly v: number;
  readonly data: unknown;
}

export interface VersionedReadOptions<T> {
  /** Current schema version of the stored shape. */
  readonly version: number;
  /**
   * Runtime check of the decoded data (storage content is untrusted). If it throws (a type guard that
   * dereferences `null`, say) the read falls back like any other invalid value.
   */
  readonly validate: (value: unknown) => value is T;
  /** Returned whenever the stored value is missing, unparsable, of another version, or invalid. */
  readonly fallback: T;
  /**
   * Upgrades data written by an older version (return undefined to discard it). The result is validated
   * like any other read; it is not written back until the caller writes.
   */
  readonly migrate?: (data: unknown, fromVersion: number) => unknown;
  /** Defaults to `safeLocalStorage`. */
  readonly storage?: SafeStorage;
}

function isEnvelope(value: unknown): value is VersionedEnvelope {
  return (
    typeof value === 'object' &&
    value !== null &&
    'v' in value &&
    'data' in value &&
    typeof value.v === 'number' &&
    Number.isInteger(value.v)
  );
}

/** Reads `{v, data}` JSON written by `writeVersioned`. Never throws; returns `fallback` on any problem. */
export function readVersioned<T>(key: string, options: VersionedReadOptions<T>): T {
  const raw = (options.storage ?? safeLocalStorage).get(key);
  if (raw === null) return options.fallback;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return options.fallback;
  }
  if (!isEnvelope(parsed)) return options.fallback;
  let data: unknown = parsed.data;
  if (parsed.v !== options.version) {
    if (!options.migrate || parsed.v > options.version) return options.fallback;
    try {
      data = options.migrate(data, parsed.v);
    } catch {
      return options.fallback;
    }
  }
  if (data === undefined) return options.fallback;
  try {
    return options.validate(data) ? data : options.fallback;
  } catch {
    return options.fallback;
  }
}

/** Writes `{v, data}` JSON. Returns false if the value is not serializable or storage refused it. */
export function writeVersioned(
  key: string,
  version: number,
  data: unknown,
  storage: SafeStorage = safeLocalStorage,
): boolean {
  let raw: string;
  try {
    // Throws on BigInt and cyclic data; the envelope itself always serializes to a string.
    raw = JSON.stringify({ v: version, data } satisfies VersionedEnvelope);
  } catch {
    return false;
  }
  return storage.set(key, raw);
}

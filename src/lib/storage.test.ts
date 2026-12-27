import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSafeStorage,
  readVersioned,
  safeLocalStorage,
  storageGet,
  storageRemove,
  storageSet,
  writeVersioned,
  type SafeStorage,
  type StorageBackend,
} from './storage.ts';

function memoryBackend(): StorageBackend & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

function throwingBackend(error: Error): StorageBackend {
  return {
    getItem: () => {
      throw error;
    },
    setItem: () => {
      throw error;
    },
    removeItem: () => {
      throw error;
    },
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('safe storage', () => {
  it('reads, writes and removes through localStorage', () => {
    expect(storageGet('k')).toBeNull();
    expect(storageSet('k', 'v')).toBe(true);
    expect(localStorage.getItem('k')).toBe('v');
    expect(safeLocalStorage.get('k')).toBe('v');
    storageRemove('k');
    expect(storageGet('k')).toBeNull();
  });

  it('never throws when storage operations throw (quota, Safari private mode)', () => {
    const storage = createSafeStorage(() => throwingBackend(new DOMException('full', 'QuotaExceededError')));
    expect(storage.get('k')).toBeNull();
    expect(storage.set('k', 'v')).toBe(false);
    expect(() => {
      storage.remove('k');
    }).not.toThrow();
  });

  it('never throws when merely accessing storage throws (blocked site data)', () => {
    const storage = createSafeStorage(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(storage.get('k')).toBeNull();
    expect(storage.set('k', 'v')).toBe(false);
    expect(() => {
      storage.remove('k');
    }).not.toThrow();
  });

  it('treats missing storage (workers, some webviews) as empty and unwritable', () => {
    const storage = createSafeStorage(() => null);
    expect(storage.get('k')).toBeNull();
    expect(storage.set('k', 'v')).toBe(false);
    storage.remove('k');
  });

  it('the default backend survives a localStorage getter that throws', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(storageGet('k')).toBeNull();
    expect(storageSet('k', 'v')).toBe(false);
  });
});

describe('versioned JSON', () => {
  const isPrefs = (value: unknown): value is { size: number } =>
    typeof value === 'object' && value !== null && 'size' in value && typeof value.size === 'number';
  const fallback = { size: 1 };
  let backend: ReturnType<typeof memoryBackend>;
  let storage: SafeStorage;

  beforeEach(() => {
    backend = memoryBackend();
    storage = createSafeStorage(() => backend);
  });

  it('round-trips a value with its version', () => {
    expect(writeVersioned('prefs', 2, { size: 3 }, storage)).toBe(true);
    expect(JSON.parse(backend.data.get('prefs') ?? '')).toEqual({ v: 2, data: { size: 3 } });
    expect(readVersioned('prefs', { version: 2, validate: isPrefs, fallback, storage })).toEqual({ size: 3 });
  });

  it('uses localStorage by default', () => {
    writeVersioned('prefs', 1, { size: 9 });
    expect(readVersioned('prefs', { version: 1, validate: isPrefs, fallback })).toEqual({ size: 9 });
  });

  it.each([
    ['missing', undefined],
    ['unparsable', '{nope'],
    ['not an envelope', JSON.stringify({ size: 3 })],
    ['envelope without data', JSON.stringify({ v: 1 })],
    ['non-integer version', JSON.stringify({ v: 1.5, data: { size: 3 } })],
    ['invalid data', JSON.stringify({ v: 1, data: { size: 'big' } })],
    ['null data', JSON.stringify({ v: 1, data: null })],
    ['bare primitive', '42'],
  ])('returns the fallback for %s content', (_label, raw) => {
    if (raw !== undefined) backend.data.set('prefs', raw);
    expect(readVersioned('prefs', { version: 1, validate: isPrefs, fallback, storage })).toBe(fallback);
  });

  it('returns the fallback for another version unless a migration handles it', () => {
    backend.data.set('prefs', JSON.stringify({ v: 1, data: { px: 14 } }));
    expect(readVersioned('prefs', { version: 2, validate: isPrefs, fallback, storage })).toBe(fallback);

    const migrate = vi.fn((data: unknown, from: number) =>
      from === 1 && typeof data === 'object' && data !== null && 'px' in data
        ? { size: Number(data.px) / 14 }
        : undefined,
    );
    expect(readVersioned('prefs', { version: 2, validate: isPrefs, fallback, storage, migrate })).toEqual({ size: 1 });
    expect(migrate).toHaveBeenCalledWith({ px: 14 }, 1);
  });

  it('never migrates data from a newer version (a downgrade) and survives throwing migrations', () => {
    backend.data.set('prefs', JSON.stringify({ v: 5, data: { size: 2 } }));
    const migrate = vi.fn(() => ({ size: 2 }));
    expect(readVersioned('prefs', { version: 2, validate: isPrefs, fallback, storage, migrate })).toBe(fallback);
    expect(migrate).not.toHaveBeenCalled();

    backend.data.set('prefs', JSON.stringify({ v: 1, data: {} }));
    const throwing = (): never => {
      throw new Error('bad migration');
    };
    expect(readVersioned('prefs', { version: 2, validate: isPrefs, fallback, storage, migrate: throwing })).toBe(
      fallback,
    );
  });

  it('validates migrated data like any other read', () => {
    backend.data.set('prefs', JSON.stringify({ v: 1, data: {} }));
    expect(
      readVersioned('prefs', { version: 2, validate: isPrefs, fallback, storage, migrate: () => ({ size: 'x' }) }),
    ).toBe(fallback);
  });

  it('returns the fallback when the validator itself throws on untrusted data', () => {
    // A typical, slightly careless type guard: it dereferences null.
    const isTheme = (value: unknown): value is { theme: string } =>
      typeof (value as { theme: string }).theme === 'string';
    const themeFallback = { theme: 'system' };
    backend.data.set('prefs', JSON.stringify({ v: 1, data: null }));
    expect(readVersioned('prefs', { version: 1, validate: isTheme, fallback: themeFallback, storage })).toBe(
      themeFallback,
    );
    backend.data.set('prefs', JSON.stringify({ v: 1, data: {} }));
    const migrate = (): unknown => null;
    expect(readVersioned('prefs', { version: 2, validate: isTheme, fallback: themeFallback, storage, migrate })).toBe(
      themeFallback,
    );
    backend.data.set('prefs', JSON.stringify({ v: 1, data: { theme: 'dark' } }));
    expect(readVersioned('prefs', { version: 1, validate: isTheme, fallback: themeFallback, storage })).toEqual({
      theme: 'dark',
    });
  });

  it('reports unserializable values and refused writes as false', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    expect(writeVersioned('prefs', 1, cyclic, storage)).toBe(false);
    expect(writeVersioned('prefs', 1, { big: 10n }, storage)).toBe(false);
    expect(backend.data.has('prefs')).toBe(false);
    const refusing = createSafeStorage(() => throwingBackend(new Error('quota')));
    expect(writeVersioned('prefs', 1, { size: 1 }, refusing)).toBe(false);
  });
});

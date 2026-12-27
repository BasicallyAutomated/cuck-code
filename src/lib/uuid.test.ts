import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The generator keeps per-session monotonic state, so every test gets a fresh module instance.
async function load() {
  vi.resetModules();
  return import('./uuid.ts');
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('uuidv7', () => {
  it('produces RFC 9562 v7 ids (version nibble 7, variant 10xx)', async () => {
    const { uuidv7, UUID_V7_PATTERN, isUuidV7 } = await load();
    for (let i = 0; i < 100; i++) {
      const id = uuidv7();
      expect(id).toMatch(UUID_V7_PATTERN);
      expect(isUuidV7(id)).toBe(true);
    }
  });

  it('embeds the Unix-ms timestamp in the first 48 bits', async () => {
    const { uuidv7, uuidv7Timestamp } = await load();
    const now = Date.UTC(2026, 9, 13, 12, 34, 56, 789);
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const id = uuidv7();
    expect(uuidv7Timestamp(id)).toBe(now);
    expect(id.slice(0, 13)).toBe(
      `${now.toString(16).padStart(12, '0').slice(0, 8)}-${now.toString(16).padStart(12, '0').slice(8)}`,
    );
  });

  it('uses only crypto.getRandomValues (no randomUUID)', async () => {
    const { uuidv7 } = await load();
    const getRandomValues = vi.spyOn(crypto, 'getRandomValues');
    const randomUUID = vi.spyOn(crypto, 'randomUUID');
    uuidv7();
    expect(getRandomValues).toHaveBeenCalledTimes(1);
    expect(randomUUID).not.toHaveBeenCalled();
  });

  it('is unique and strictly increasing within one millisecond', async () => {
    const { uuidv7 } = await load();
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const ids = Array.from({ length: 2_000 }, () => uuidv7());
    expect(new Set(ids).size).toBe(ids.length);
    const sorted = [...ids].sort();
    expect(sorted).toEqual(ids);
  });

  it('never goes back in time when the clock does', async () => {
    const { uuidv7, uuidv7Timestamp } = await load();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(2_000_000);
    const first = uuidv7();
    now.mockReturnValue(1_000_000);
    const second = uuidv7();
    expect(second > first).toBe(true);
    expect(uuidv7Timestamp(second)).toBe(2_000_000);
  });

  it('advances the timestamp when the 12-bit counter overflows within one millisecond', async () => {
    const { uuidv7, uuidv7Timestamp } = await load();
    vi.spyOn(Date, 'now').mockReturnValue(5_000_000);
    // Counter starts in [0, 2047] and has 4096 values: 5000 ids in one ms must overflow at least once.
    const ids = Array.from({ length: 5_000 }, () => uuidv7());
    const stamps = ids.map(uuidv7Timestamp);
    expect(Math.max(...stamps)).toBeGreaterThan(5_000_000);
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('uuidv7Timestamp rejects non-v7 strings', async () => {
    const { uuidv7Timestamp, isUuidV7 } = await load();
    expect(uuidv7Timestamp('not-a-uuid')).toBeNaN();
    expect(isUuidV7('123e4567-e89b-42d3-a456-426614174000')).toBe(false);
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  INPUT_SOURCE_MAX_CHARS,
  INPUT_SOURCE_REFUSALS,
  inputLocationRefusal,
  inputSourceRefusal,
  isForbiddenInputSource,
  type InputSourcePlatform,
  type InputSourceRefusal,
} from './input-sources.ts';

interface Table {
  readonly ownDataDirs: Readonly<Record<InputSourcePlatform, readonly string[]>>;
  readonly cases: readonly Row[];
  readonly locationCases: readonly Row[];
}

interface Row {
  readonly platform: InputSourcePlatform;
  readonly path: string;
  readonly expect: InputSourceRefusal | null;
}

/** The shared table (the Rust worker's mirror runs the same file). */
const TABLE = JSON.parse(readFileSync(new URL('./input-sources.cases.json', import.meta.url), 'utf8')) as Table;

describe('isForbiddenInputSource (the shared table)', () => {
  it.each(TABLE.cases.map((row) => [row.platform, JSON.stringify(row.path), row.expect, row] as const))(
    '%s %s → %s',
    (_platform, _shown, expected, row) => {
      const ctx = { platform: row.platform, ownDataDirs: TABLE.ownDataDirs[row.platform] };
      expect(inputSourceRefusal(row.path, ctx)).toBe(expected);
      expect(isForbiddenInputSource(row.path, ctx)).toBe(expected !== null);
    },
  );

  it('covers every refusal on every platform the table names', () => {
    const seen = new Set(TABLE.cases.map((row) => row.expect));
    for (const reason of INPUT_SOURCE_REFUSALS) expect(seen.has(reason), reason).toBe(true);
    expect(seen.has(null)).toBe(true);
    for (const platform of ['linux', 'macos', 'windows'] as const)
      expect(TABLE.cases.some((row) => row.platform === platform && row.expect === null)).toBe(true);
  });

  it('refuses an over-long path and knows nothing of the data folders it is not told', () => {
    const ctx = { platform: 'linux', ownDataDirs: [] } as const;
    expect(inputSourceRefusal(`/srv/${'a'.repeat(INPUT_SOURCE_MAX_CHARS)}`, ctx)).toBe('malformed');
    expect(inputSourceRefusal('/opt/autohub/data/code-worker', ctx)).toBeNull();
  });
});

describe('inputLocationRefusal (the shared location table, review F1)', () => {
  it.each(TABLE.locationCases.map((row) => [row.platform, JSON.stringify(row.path), row.expect, row] as const))(
    '%s %s → %s',
    (_platform, _shown, expected, row) => {
      const ctx = { platform: row.platform, ownDataDirs: TABLE.ownDataDirs[row.platform] };
      expect(inputLocationRefusal(row.path, ctx)).toBe(expected);
    },
  );

  it('refuses everything a source refuses (a location is never laxer than a source)', () => {
    for (const row of TABLE.cases) {
      const ctx = { platform: row.platform, ownDataDirs: TABLE.ownDataDirs[row.platform] };
      if (row.expect !== null) expect(inputLocationRefusal(row.path, ctx), row.path).toBe(row.expect);
    }
  });
});

/**
 * The CLI's naming style comes from the APP's display preferences (A1.14 (4)), read from the engine; its own config key
 * is only the offline fallback. Proven on the real local engine (the preference the person sets in the app wins over a
 * differing config key), with the fallback when the engine cannot answer, and a mutant that reads the config instead.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '../src/connect.ts';
import { appNamingStyle, type CliNamingStyle } from '../src/naming.ts';
import { cliPaths } from '../src/paths.ts';
import { testEnv } from './helpers.ts';

type Reader = (
  client: Parameters<typeof appNamingStyle>[0],
  fallback: CliNamingStyle | null,
) => Promise<CliNamingStyle | null>;
/** Mutant: the CLI reads its own config key, never the app's preferences. */
const readsConfig: Reader = (_client, fallback) => Promise.resolve(fallback);

const fake = (namingStyle: 'default' | 'cuck' | 'standard') =>
  ({ api: { getDisplayPreferences: () => Promise.resolve({ namingStyle }) } }) as unknown as Parameters<
    typeof appNamingStyle
  >[0];
const failing = {
  api: { getDisplayPreferences: () => Promise.reject(new Error('offline')) },
} as unknown as Parameters<typeof appNamingStyle>[0];

async function check(read: Reader): Promise<string[]> {
  const failures: string[] = [];
  if ((await read(fake('standard'), 'cuck')) !== 'standard')
    failures.push('the app’s standard did not beat the config’s cuck');
  if ((await read(fake('cuck'), 'standard')) !== 'cuck')
    failures.push('the app’s cuck did not beat the config’s standard');
  if ((await read(fake('default'), 'cuck')) !== null) failures.push('"default" did not follow the brand (null)');
  return failures;
}

const temps: { dispose(): Promise<void> }[] = [];
afterAll(async () => {
  for (const t of temps) await t.dispose();
});

describe('the CLI’s naming style (A1.14)', () => {
  it('reads the app’s display preference, and the config key only when the engine cannot answer', async () => {
    expect(await check(appNamingStyle)).toEqual([]);
    expect((await check(readsConfig)).length).toBeGreaterThan(0);
    expect(await appNamingStyle(failing, 'cuck')).toBe('cuck');
    expect(await appNamingStyle(failing, null)).toBeNull();
  });

  it('follows the preference the person set on the real local engine', async () => {
    const t = await testEnv();
    temps.push(t);
    const connection = await connect({ mock: false, server: 'local', paths: cliPaths(t.env), env: t.env });
    try {
      expect(await appNamingStyle(connection.client, 'standard')).toBeNull();
      await connection.client.api.updateDisplayPreferences({ namingStyle: 'cuck' });
      expect(await appNamingStyle(connection.client, 'standard')).toBe('cuck');
      await connection.client.api.updateDisplayPreferences({ namingStyle: 'standard' });
      expect(await appNamingStyle(connection.client, 'cuck')).toBe('standard');
    } finally {
      await connection.dispose();
    }
  }, 120_000);
});

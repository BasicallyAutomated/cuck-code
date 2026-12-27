/**
 * The app secret's keychain service is the brand's, and an install that kept its secret under the old `app` service
 * keeps it (L.2 remains). Before the launchers named the brand, APP_NAME was unset ("App") and every install's entry
 * was `app/<ref>`; the brand's is `<its slug>/<ref>` (`acme-code/<ref>` for an Acme Code brand).
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { brand } from '../../../brand/brand.config.ts';
import { withBrandFolders } from '../app-folder/boot.ts';
import { loadConfig } from '../config.ts';
import {
  APP_SECRET_MARKER,
  AppSecretError,
  LEGACY_KEYCHAIN_SERVICE,
  keychainRef,
  keychainService,
  loadAppSecret,
  withLocalAppSecret,
  type KeychainEntry,
} from './app-secret.ts';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
const scratch = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'keychain-service-'));
  dirs.push(dir);
  return dir;
};

/** A keychain in memory with one entry per (service, ref), as the Secret Service and the Credential Manager keep. */
function memoryKeychains(refuseWritesTo: readonly string[] = []) {
  const entries = new Map<string, string>();
  const reads = new Map<string, number>();
  const entryFor = (service: string, ref: string): KeychainEntry => {
    const key = `${service}/${ref}`;
    return {
      read: () => {
        reads.set(service, (reads.get(service) ?? 0) + 1);
        return Promise.resolve(entries.get(key) ?? null);
      },
      write: (value) => {
        if (refuseWritesTo.includes(service)) return Promise.reject(new Error('locked'));
        entries.set(key, value);
        return Promise.resolve();
      },
      remove: () => {
        entries.delete(key);
        return Promise.resolve();
      },
    };
  };
  return { entries, reads, keychainFor: entryFor };
}

describe('the keychain service is the brand', () => {
  it("the engine's APP_NAME is the brand's, so its keychain service is too", () => {
    const service = keychainService(loadConfig(withBrandFolders({ DATABASE_URL: 'sqlite::memory:' })).APP_NAME);
    expect(service).toBe(keychainService(brand.app.name));
    expect(service).not.toBe(LEGACY_KEYCHAIN_SERVICE);
    // A name the person set wins.
    expect(loadConfig(withBrandFolders({ DATABASE_URL: 'sqlite::memory:', APP_NAME: 'Acme Code' })).APP_NAME).toBe(
      'Acme Code',
    );
  });

  it('negative control: an engine started with no APP_NAME (before) used the old literal, not the brand', () => {
    const before = keychainService(loadConfig({ DATABASE_URL: 'sqlite::memory:' }).APP_NAME);
    expect(before).toBe(LEGACY_KEYCHAIN_SERVICE);
    expect(before).not.toBe(keychainService(brand.app.name));
  });
});

describe('the one-time move from "app"', () => {
  const brandService = keychainService(brand.app.name);

  it('an install whose secret is under "app" keeps it, moved once to the brand and the old entry removed', async () => {
    const dir = await scratch();
    const keychains = memoryKeychains();
    const ref = keychainRef(dir);
    // The install as it was: its first launch kept the secret under "app".
    const before = await loadAppSecret({ dir, service: LEGACY_KEYCHAIN_SERVICE, keychainFor: keychains.keychainFor });
    expect(before).toMatchObject({ store: 'keychain', created: true });
    expect([...keychains.entries.keys()]).toEqual([`app/${ref}`]);

    const after = await loadAppSecret({ dir, service: brandService, keychainFor: keychains.keychainFor });
    expect(after).toEqual({ secret: before.secret, store: 'keychain', created: false });
    expect([...keychains.entries.entries()]).toEqual([[`${brandService}/${ref}`, before.secret]]);
    // The marker is unchanged (the store and the ref are the same).
    expect(JSON.parse(await readFile(join(dir, APP_SECRET_MARKER), 'utf8'))).toEqual({
      v: 1,
      store: 'keychain',
      ref,
    });

    // Once: the next launch reads the brand's entry and never looks under "app" again.
    const legacyReads = keychains.reads.get(LEGACY_KEYCHAIN_SERVICE);
    expect(await loadAppSecret({ dir, service: brandService, keychainFor: keychains.keychainFor })).toEqual(after);
    expect(keychains.reads.get(LEGACY_KEYCHAIN_SERVICE)).toBe(legacyReads);
  });

  it('negative control: with no move (only the brand looked at) the same install loses its secret', async () => {
    const dir = await scratch();
    const keychains = memoryKeychains();
    await loadAppSecret({ dir, service: LEGACY_KEYCHAIN_SERVICE, keychainFor: keychains.keychainFor });
    await expect(
      loadAppSecret({ dir, service: brandService, keychainFor: keychains.keychainFor, legacyServices: [] }),
    ).rejects.toThrow(AppSecretError);
  });

  it('a keychain that refuses the copy keeps the old entry, and the secret', async () => {
    const dir = await scratch();
    const keychains = memoryKeychains([brandService]);
    const before = await loadAppSecret({ dir, service: LEGACY_KEYCHAIN_SERVICE, keychainFor: keychains.keychainFor });
    const after = await loadAppSecret({ dir, service: brandService, keychainFor: keychains.keychainFor });
    expect(after.secret).toBe(before.secret);
    expect([...keychains.entries.keys()]).toEqual([`app/${keychainRef(dir)}`]);
  });

  it('a fresh install keeps its secret under the brand only', async () => {
    const dir = await scratch();
    const keychains = memoryKeychains();
    const first = await loadAppSecret({ dir, service: brandService, keychainFor: keychains.keychainFor });
    expect([...keychains.entries.entries()]).toEqual([[`${brandService}/${keychainRef(dir)}`, first.secret]]);
  });

  it('through the engine boot: an old install launched with the brand reads the same secret', async () => {
    const dir = await scratch();
    const keychains = memoryKeychains();
    const DATABASE_URL = `sqlite:${join(dir, 'cuck.db')}`;
    const base = {
      DATABASE_URL,
      SERVER_SECRET: 'ephemeral-ephemeral-ephemeral-ephemeral',
      secretIsEphemeral: true,
      LOCAL_VAULT_STORE: 'auto' as const,
    };
    const old = await withLocalAppSecret({ ...base, APP_NAME: 'App' }, { keychainFor: keychains.keychainFor });
    const config = loadConfig(withBrandFolders({ DATABASE_URL }));
    const now = await withLocalAppSecret(
      { ...base, APP_NAME: config.APP_NAME },
      { keychainFor: keychains.keychainFor },
    );
    expect(old.appSecretStore).toBe('keychain');
    expect(now.SERVER_SECRET).toBe(old.SERVER_SECRET);
    expect([...keychains.entries.keys()]).toEqual([`${brandService}/${keychainRef(dir)}`]);
  });
});

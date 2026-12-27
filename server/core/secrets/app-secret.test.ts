import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_KEY_PURPOSES, appKeyLabel, deriveAppKey, secretFor, type AppKeyPurpose } from './app-keys.ts';
import {
  APP_SECRET_FILE,
  APP_SECRET_MARKER,
  AppSecretError,
  appSecretDir,
  keychainRef,
  keychainService,
  loadAppSecret,
  withLocalAppSecret,
  type KeychainEntry,
} from './app-secret.ts';
import { credentialPrelude, credentialScript, powershellArgs } from './windows-credentials.ts';

const PURPOSES = Object.keys(APP_KEY_PURPOSES) as AppKeyPurpose[];
const SECRET = 'app-secret-app-secret-app-secret-app-secret';
const posix = process.platform !== 'win32';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
const scratch = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'app-secret-'));
  dirs.push(dir);
  return dir;
};

/** A keychain in memory that can be switched off (the session lost its bus). */
function memoryKeychain(): KeychainEntry & { value: string | null; reads: number } {
  const entry = {
    value: null as string | null,
    reads: 0,
    read() {
      entry.reads += 1;
      return Promise.resolve(entry.value);
    },
    write(value: string) {
      entry.value = value;
      return Promise.resolve();
    },
  };
  return entry;
}

describe('app keys: one per use, from one secret', () => {
  it('every purpose has its own HKDF label and its own key', () => {
    const labels = PURPOSES.map(appKeyLabel);
    expect(new Set(labels).size).toBe(PURPOSES.length);
    const keys = PURPOSES.map((purpose) => deriveAppKey(SECRET, purpose));
    expect(new Set(keys).size).toBe(PURPOSES.length);
    for (const key of keys) {
      expect(key).not.toContain(SECRET);
      expect(Buffer.from(key, 'base64url')).toHaveLength(32);
    }
    // The briefed uses are all there.
    for (const purpose of ['previews', 'webhooks', 'uploads', 'project-secrets', 'credentials', 'hub-link-seal']) {
      expect(PURPOSES).toContain(purpose);
    }
  });

  it('a key depends on the secret, and is stable for it', () => {
    expect(deriveAppKey(SECRET, 'webhooks')).toBe(deriveAppKey(SECRET, 'webhooks'));
    expect(deriveAppKey(`${SECRET}x`, 'webhooks')).not.toBe(deriveAppKey(SECRET, 'webhooks'));
  });

  it('every purpose derives from the app secret', () => {
    const local = { SERVER_SECRET: SECRET };
    for (const purpose of PURPOSES) expect(secretFor(local, purpose)).toBe(deriveAppKey(SECRET, purpose));
  });

  it('a CREDENTIAL_KEY from the environment is used as given for the credential purposes only', () => {
    const withCredentialKey = { SERVER_SECRET: SECRET, CREDENTIAL_KEY: 'credential-key-credential-key-credential' };
    expect(secretFor(withCredentialKey, 'credentials')).toBe(withCredentialKey.CREDENTIAL_KEY);
    expect(secretFor(withCredentialKey, 'project-secrets')).toBe(withCredentialKey.CREDENTIAL_KEY);
    expect(secretFor(withCredentialKey, 'hub-link-seal')).toBe(withCredentialKey.CREDENTIAL_KEY);
    expect(secretFor(withCredentialKey, 'previews')).toBe(deriveAppKey(SECRET, 'previews'));
  });
});

describe('the app secret vault', () => {
  it('headless: makes a 0600 file at the first launch and reads the same secret back', async () => {
    const dir = await scratch();
    const first = await loadAppSecret({ dir, service: 'app', keychain: null });
    expect(first).toMatchObject({ store: 'file', created: true });
    if (posix) expect((await stat(join(dir, APP_SECRET_FILE))).mode & 0o777).toBe(0o600);
    expect((await readFile(join(dir, APP_SECRET_FILE), 'utf8')).trim()).toBe(first.secret);
    const again = await loadAppSecret({ dir, service: 'app', keychain: null });
    expect(again).toEqual({ secret: first.secret, store: 'file', created: false });
  });

  it.skipIf(!posix)('refuses a secret file others may read', async () => {
    const dir = await scratch();
    await loadAppSecret({ dir, service: 'app', keychain: null });
    await chmod(join(dir, APP_SECRET_FILE), 0o644);
    await expect(loadAppSecret({ dir, service: 'app', keychain: null })).rejects.toThrow(AppSecretError);
  });

  it('desktop: keeps the secret in the keychain (no file), one entry per app folder', async () => {
    const dir = await scratch();
    const keychain = memoryKeychain();
    const first = await loadAppSecret({ dir, service: 'app', keychain });
    expect(first).toMatchObject({ store: 'keychain', created: true });
    expect(keychain.value).toBe(first.secret);
    await expect(stat(join(dir, APP_SECRET_FILE))).rejects.toThrow();
    expect(JSON.parse(await readFile(join(dir, APP_SECRET_MARKER), 'utf8'))).toEqual({
      v: 1,
      store: 'keychain',
      ref: keychainRef(dir),
    });
    expect(await loadAppSecret({ dir, service: 'app', keychain })).toEqual({
      secret: first.secret,
      store: 'keychain',
      created: false,
    });
    expect(keychainRef(dir)).not.toBe(keychainRef(`${dir}-other`));
  });

  it('never forks a second secret when the keychain that holds it cannot be reached', async () => {
    const dir = await scratch();
    await loadAppSecret({ dir, service: 'app', keychain: memoryKeychain() });
    // The same folder, a session with no keychain (over ssh), or a keychain that lost the entry.
    await expect(loadAppSecret({ dir, service: 'app', keychain: null })).rejects.toThrow(AppSecretError);
    await expect(loadAppSecret({ dir, service: 'app', keychain: memoryKeychain() })).rejects.toThrow(AppSecretError);
    await expect(stat(join(dir, APP_SECRET_FILE))).rejects.toThrow();
  });

  it('falls back to the file when the keychain refuses at the first launch', async () => {
    const dir = await scratch();
    const broken: KeychainEntry = {
      read: () => Promise.reject(new Error('locked')),
      write: () => Promise.reject(new Error('locked')),
    };
    expect(await loadAppSecret({ dir, service: 'app', keychain: broken })).toMatchObject({
      store: 'file',
      created: true,
    });
  });

  it('two first launches at once in one folder end with one secret', async () => {
    const dir = await scratch();
    const [a, b] = await Promise.all([
      loadAppSecret({ dir, service: 'app', keychain: null }),
      loadAppSecret({ dir, service: 'app', keychain: null }),
    ]);
    expect(a.secret).toBe(b.secret);
  });

  it('a file left without its marker is the secret (recorded, not replaced)', async () => {
    const dir = await scratch();
    const secret = 'Z'.repeat(43);
    await writeFile(join(dir, APP_SECRET_FILE), `${secret}\n`, { mode: 0o600 });
    expect(await loadAppSecret({ dir, service: 'app', keychain: memoryKeychain() })).toEqual({
      secret,
      store: 'file',
      created: false,
    });
  });
});

describe('withLocalAppSecret', () => {
  const base = {
    SERVER_SECRET: 'ephemeral-ephemeral-ephemeral-ephemeral',
    secretIsEphemeral: true,
    LOCAL_VAULT_STORE: 'file' as const,
    APP_NAME: 'Acme Code',
  };

  it('local mode: the app secret from the vault beside the database', async () => {
    const dir = await scratch();
    const config = await withLocalAppSecret({ ...base, DATABASE_URL: `sqlite:${join(dir, 'cuck.db')}` });
    expect(config.secretIsEphemeral).toBe(false);
    expect(config.appSecretStore).toBe('file');
    expect(config.SERVER_SECRET).toBe((await readFile(join(dir, APP_SECRET_FILE), 'utf8')).trim());
  });

  it('a secret from the environment and a memory database are left alone', async () => {
    const dir = await scratch();
    const url = `sqlite:${join(dir, 'cuck.db')}`;
    const fromEnv = await withLocalAppSecret({ ...base, DATABASE_URL: url, secretIsEphemeral: false });
    expect(fromEnv.SERVER_SECRET).toBe(base.SERVER_SECRET);
    const memory = await withLocalAppSecret({ ...base, DATABASE_URL: 'sqlite::memory:' });
    expect(memory.SERVER_SECRET).toBe(base.SERVER_SECRET);
    await expect(stat(join(dir, APP_SECRET_FILE))).rejects.toThrow();
  });

  it('the vault folder and the keychain service', () => {
    expect(appSecretDir({ DATABASE_URL: 'sqlite:/data/app/cuck.db' })).toBe('/data/app');
    expect(appSecretDir({ DATABASE_URL: 'sqlite:/data/app/cuck.db', LOCAL_VAULT_DIR: '/vault' })).toBe('/vault');
    expect(appSecretDir({ DATABASE_URL: 'sqlite::memory:' })).toBeNull();
    expect(keychainService('Acme Code')).toBe('acme-code');
    expect(keychainService('!!')).toBe('app');
  });
});

describe('the Windows Credential Manager script', () => {
  it('never carries a value, and the value goes on stdin', () => {
    const write = credentialScript('write', 'acme-code:app-secret/0123456789abcdef');
    expect(write).toContain('[Console]::In.ReadToEnd()');
    expect(write).toContain("'acme-code:app-secret/0123456789abcdef'");
    const args = powershellArgs(write);
    expect(args.slice(0, 4)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand']);
    expect(Buffer.from(args[4] ?? '', 'base64').toString('utf16le')).toBe(write);
    expect(credentialScript('read', 'a:b')).toContain('exit 3');
  });

  it('removes a credential by target, and a missing one is not an error', () => {
    const remove = credentialScript('delete', 'app:app-secret/0123456789abcdef');
    expect(remove).toContain("[AppCred]::Delete('app:app-secret/0123456789abcdef'); exit 0");
    expect(remove).toContain('if (e == 1168) return;');
    expect(remove.startsWith(credentialPrelude())).toBe(true);
  });

  it('refuses a target that could break out of its quotes', () => {
    expect(() => credentialScript('read', "a'; Remove-Item x; '")).toThrow();
    expect(() => credentialScript('read', '')).toThrow();
  });
});

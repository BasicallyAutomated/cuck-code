/**
 * The app secret of local mode (L.2): ONE random secret per app folder, created at the first launch and read back at
 * every later one, from which every key derives (./app-keys.ts). Only LOCAL_TOKEN stays per launch.
 *
 * Where it is kept (the vault):
 *  - KEYCHAIN on a desktop: the Linux Secret Service through `secret-tool` (when the environment names a session
 *    bus), the Windows Credential Manager (./windows-credentials.ts). The value travels on stdin/stdout only.
 *  - FILE on a headless box (or when the keychain does not answer): `app-secret.key` under the app folder, 0600 in a
 *    0700 folder, refused at load when anyone else may read it (POSIX).
 *
 * `app-secret.json` beside it records which of the two holds it. Once recorded, a launch reads only from there and
 * never makes a new secret: a desktop session started without its keychain (over ssh, a locked bus) stops with a
 * clear error instead of quietly forking a second secret that cannot open what the first one sealed.
 *
 * The keychain entry's service is the brand's (`keychainService(APP_NAME)`, `Acme Code` → `acme-code`). Before the
 * launchers named the brand to the engine (L.2 remains), APP_NAME was unset and every desktop and CLI install kept its
 * secret under the service `app` (LEGACY_KEYCHAIN_SERVICE): a launch that finds nothing under the brand's service moves
 * that entry across once (written, read back, then the old one removed), so an install keeps its secret.
 *
 * The old hosted build never comes here: it reads SERVER_SECRET from the environment, as before.
 */
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { databaseTarget } from '../config.ts';
import { SecretToolVault } from './local-vault.ts';
import { Secret } from './secret.ts';
import { WindowsCredential } from './windows-credentials.ts';

export const APP_SECRET_FILE = 'app-secret.key';
export const APP_SECRET_MARKER = 'app-secret.json';
const LOCK_FILE = 'app-secret.lock';
const SECRET_SHAPE = /^[A-Za-z0-9_-]{43,}$/;
/** The service every install used while APP_NAME was unset (`keychainService('App')`): moved from once. */
export const LEGACY_KEYCHAIN_SERVICE = 'app';

export type AppSecretStore = 'keychain' | 'file';

export class AppSecretError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppSecretError';
  }
}

/** One keychain value: what both adapters offer. */
export interface KeychainEntry {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  /** Removes the value (nothing when there is none). */
  remove?(): Promise<void>;
}

export interface AppSecretOptions {
  /** The app folder (the one that holds the database). */
  readonly dir: string;
  /** The keychain entry's service name. */
  readonly service: string;
  /** The environment that decides whether a keychain is there (a test's never reaches the person's keychain). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: NodeJS.Platform;
  /** Tests: the keychain to use (null: none), instead of the platform's. */
  readonly keychain?: KeychainEntry | null;
  /** Tests: the keychain entry of a service (null: none), instead of the platform's; `keychain` wins over it. */
  readonly keychainFor?: (service: string, ref: string) => KeychainEntry | null;
  /** The services an older install may hold the secret under (default: LEGACY_KEYCHAIN_SERVICE). */
  readonly legacyServices?: readonly string[];
}

export interface LoadedAppSecret {
  readonly secret: string;
  readonly store: AppSecretStore;
  /** True on the launch that made it. */
  readonly created: boolean;
}

interface Marker {
  readonly v: 1;
  readonly store: AppSecretStore;
  readonly ref: string;
}

/** The keychain reference of an app folder: one entry per folder, so two app folders never share (or clobber) one. */
export const keychainRef = (dir: string): string =>
  `app-secret/${createHash('sha256').update(resolve(dir)).digest('hex').slice(0, 16)}`;

function keychainOf(options: AppSecretOptions, service: string, ref: string): KeychainEntry | null {
  if (options.keychain !== undefined) return options.keychain;
  if (options.keychainFor !== undefined) return options.keychainFor(service, ref);
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  if (platform === 'linux' && (env['DBUS_SESSION_BUS_ADDRESS'] ?? '') !== '') {
    const vault = new SecretToolVault(service);
    return {
      read: async () => (await vault.get(ref))?.reveal() ?? null,
      write: (value) => vault.put(ref, new Secret(value)),
      remove: () => vault.delete(ref),
    };
  }
  if (platform === 'win32') return new WindowsCredential(`${service}:${ref}`);
  return null;
}

const platformKeychain = (options: AppSecretOptions, ref: string): KeychainEntry | null =>
  keychainOf(options, options.service, ref);

/**
 * The one-time move from an older service (see the header): the secret an older install kept under a legacy service,
 * copied to the brand's and the old entry removed once the copy reads back. A copy the keychain refuses leaves the old
 * entry in place (the next launch tries again); the secret is kept either way. Null: no older entry holds one.
 */
async function moveFromLegacyService(options: AppSecretOptions, ref: string): Promise<string | null> {
  const legacy = (options.legacyServices ?? [LEGACY_KEYCHAIN_SERVICE]).filter((name) => name !== options.service);
  for (const service of legacy) {
    const old = keychainOf(options, service, ref);
    if (old === null) continue;
    const value = await old.read().catch(() => null);
    if (value === null || !SECRET_SHAPE.test(value)) continue;
    const current = platformKeychain(options, ref);
    try {
      if (current === null) return value;
      await current.write(value);
      if ((await current.read()) === value) await old.remove?.();
    } catch {
      // The copy did not take, or the old entry stays: the secret is still the one it was.
    }
    return value;
  }
  return null;
}

async function readMarker(dir: string): Promise<Marker | null> {
  try {
    const marker = JSON.parse(await readFile(join(dir, APP_SECRET_MARKER), 'utf8')) as Partial<Marker>;
    if (marker.v === 1 && (marker.store === 'keychain' || marker.store === 'file') && typeof marker.ref === 'string')
      return marker as Marker;
  } catch {
    // none yet
  }
  return null;
}

async function writeAtomic(path: string, text: string): Promise<void> {
  const tmp = `${path}.${String(process.pid)}.tmp`;
  await writeFile(tmp, text, { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, path);
}

async function readFileSecret(dir: string, platform: NodeJS.Platform): Promise<string | null> {
  const path = join(dir, APP_SECRET_FILE);
  let mode: number;
  try {
    mode = (await stat(path)).mode;
  } catch {
    return null;
  }
  if (platform !== 'win32' && (mode & 0o077) !== 0) {
    throw new AppSecretError(`${APP_SECRET_FILE} may be read by others (chmod 600 it): refused`);
  }
  const value = (await readFile(path, 'utf8')).trim();
  if (!SECRET_SHAPE.test(value)) throw new AppSecretError(`${APP_SECRET_FILE} does not hold an app secret`);
  return value;
}

/** Serialises the first launch: two engines starting at once in one folder must not make two secrets. */
async function withLock<T>(dir: string, work: () => Promise<T>): Promise<T> {
  const path = join(dir, LOCK_FILE);
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      const handle = await open(path, 'wx', 0o600);
      await handle.close();
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const age = Date.now() - (await stat(path).catch(() => ({ mtimeMs: Date.now() }))).mtimeMs;
      if (age > 30_000) await rm(path, { force: true });
      else if (Date.now() > deadline) throw new AppSecretError('another launch holds the app secret lock');
      else await new Promise((done) => setTimeout(done, 100));
    }
  }
  try {
    return await work();
  } finally {
    await rm(path, { force: true });
  }
}

/** The app secret of `dir`: read from the vault, or made and stored on the first launch. */
export async function loadAppSecret(options: AppSecretOptions): Promise<LoadedAppSecret> {
  const dir = resolve(options.dir);
  const platform = options.platform ?? process.platform;
  const ref = keychainRef(dir);
  await mkdir(dir, { recursive: true, mode: 0o700 });

  const fromMarker = async (marker: Marker): Promise<LoadedAppSecret> => {
    if (marker.store === 'file') {
      const secret = await readFileSecret(dir, platform);
      if (secret === null) throw new AppSecretError(`the app secret file is missing (${APP_SECRET_FILE})`);
      return { secret, store: 'file', created: false };
    }
    const keychain = platformKeychain(options, marker.ref);
    if (keychain === null) {
      throw new AppSecretError(
        'the app secret is in the OS keychain, which this session cannot reach (no session bus)',
      );
    }
    const secret = (await keychain.read()) ?? (await moveFromLegacyService(options, marker.ref));
    if (secret === null || !SECRET_SHAPE.test(secret)) {
      throw new AppSecretError('the app secret is missing from the OS keychain');
    }
    return { secret, store: 'keychain', created: false };
  };

  const recorded = await readMarker(dir);
  if (recorded !== null) return fromMarker(recorded);

  return withLock(dir, async () => {
    const again = await readMarker(dir);
    if (again !== null) return fromMarker(again);
    // A file from before the marker (or a lost marker): it is the secret; record it.
    const existing = await readFileSecret(dir, platform);
    if (existing !== null) {
      await writeAtomic(join(dir, APP_SECRET_MARKER), JSON.stringify({ v: 1, store: 'file', ref } satisfies Marker));
      return { secret: existing, store: 'file', created: false };
    }
    const secret = randomBytes(32).toString('base64url');
    const keychain = platformKeychain(options, ref);
    let store: AppSecretStore = 'file';
    if (keychain !== null) {
      try {
        await keychain.write(secret);
        if ((await keychain.read()) === secret) store = 'keychain';
      } catch {
        // The keychain did not answer: the file below.
      }
    }
    if (store === 'file') await writeAtomic(join(dir, APP_SECRET_FILE), `${secret}\n`);
    await writeAtomic(join(dir, APP_SECRET_MARKER), JSON.stringify({ v: 1, store, ref } satisfies Marker));
    return { secret, store, created: true };
  });
}

/** What `withLocalAppSecret` reads of the configuration. */
export interface LocalSecretConfig {
  readonly DATABASE_URL: string;
  readonly SERVER_SECRET: string;
  readonly secretIsEphemeral: boolean;
  readonly LOCAL_VAULT_DIR?: string | undefined;
  readonly LOCAL_VAULT_STORE: 'auto' | 'file';
  readonly APP_NAME: string;
}

/** The app folder of a local configuration: LOCAL_VAULT_DIR, else the database's folder; null for a memory database. */
export function appSecretDir(config: Pick<LocalSecretConfig, 'DATABASE_URL' | 'LOCAL_VAULT_DIR'>): string | null {
  if (config.LOCAL_VAULT_DIR !== undefined) return config.LOCAL_VAULT_DIR;
  const target = databaseTarget(config);
  if (target.url.startsWith(':memory:') || target.url === '') return null;
  return dirname(resolve(target.url));
}

/** The keychain service of an app: its name, plain (`Acme Code` → `acme-code`). */
export const keychainService = (appName: string): string =>
  appName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'app';

/**
 * Local mode: the configuration with its app secret from the vault, unless one came from the environment (a key from
 * the environment is held in memory, as before) or the database lives in memory (nothing persists anyway).
 */
export async function withLocalAppSecret<T extends LocalSecretConfig>(
  config: T,
  options: Pick<AppSecretOptions, 'env' | 'platform' | 'keychain' | 'keychainFor' | 'legacyServices'> = {},
): Promise<T & { readonly appSecretStore: AppSecretStore | null }> {
  if (!config.secretIsEphemeral) return { ...config, appSecretStore: null };
  const dir = appSecretDir(config);
  if (dir === null) return { ...config, appSecretStore: null };
  const loaded = await loadAppSecret({
    ...options,
    ...(config.LOCAL_VAULT_STORE === 'file' ? { keychain: null } : {}),
    dir,
    service: keychainService(config.APP_NAME),
  });
  return { ...config, SERVER_SECRET: loaded.secret, secretIsEphemeral: false, appSecretStore: loaded.store };
}

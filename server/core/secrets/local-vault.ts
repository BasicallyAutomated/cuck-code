/**
 * The vault for local mode (the desktop app and the CLI's own server): the OS keychain where there is one, else an
 * encrypted file.
 *  - KEYCHAIN: Linux Secret Service through `secret-tool` (the secret goes over stdin, never argv, so `ps` cannot see
 *    it). Other platforms use the file vault until a keychain adapter that avoids argv is added (macOS `security` takes
 *    the password as an argument; that is refused here on purpose).
 *  - FILE: `credentials.vault` (0600) holding one AES-256-GCM value per ref, with each ref as the AAD. Its key comes
 *    from `CC_VAULT_PASSPHRASE` (scrypt) when set, else from a random key file beside it (0600): that protects the
 *    file from being read in a backup or a copy, not from someone who owns the whole account. It says so; it is not
 *    sold as more.
 */
import { execFile } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Secret } from './secret.ts';
import { open, seal } from './seal.ts';
import type { CredentialVault } from './vault.ts';

interface FileShape {
  readonly v: 1;
  readonly salt: string | null;
  readonly items: Record<string, string>;
}

export interface FileVaultOptions {
  readonly dir: string;
  /** From CC_VAULT_PASSPHRASE when the person set one. */
  readonly passphrase?: string;
}

export class FileVault implements CredentialVault {
  readonly #path: string;
  readonly #keyPath: string;
  readonly #passphrase: string | undefined;
  /** Serialises writes: two puts must not both read the old file. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: FileVaultOptions) {
    this.#path = join(options.dir, 'credentials.vault');
    this.#keyPath = join(options.dir, 'credentials.key');
    this.#passphrase = options.passphrase;
  }

  async #read(): Promise<FileShape> {
    try {
      return JSON.parse(await readFile(this.#path, 'utf8')) as FileShape;
    } catch {
      return { v: 1, salt: this.#passphrase === undefined ? null : randomBytes(16).toString('base64url'), items: {} };
    }
  }

  async #key(file: FileShape): Promise<Buffer> {
    if (this.#passphrase !== undefined) {
      return scryptSync(this.#passphrase, Buffer.from(file.salt ?? '', 'base64url'), 32);
    }
    try {
      return Buffer.from(await readFile(this.#keyPath, 'utf8'), 'base64url');
    } catch {
      const key = randomBytes(32);
      await mkdir(dirname(this.#keyPath), { recursive: true, mode: 0o700 });
      await writeFile(this.#keyPath, key.toString('base64url'), { mode: 0o600 });
      return key;
    }
  }

  async #write(file: FileShape): Promise<void> {
    await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
    const tmp = `${this.#path}.${String(process.pid)}.tmp`;
    await writeFile(tmp, JSON.stringify(file), { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, this.#path);
  }

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(work, work);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  put(ref: string, secret: Secret): Promise<void> {
    return this.#serial(async () => {
      const file = await this.#read();
      const key = await this.#key(file);
      await this.#write({ ...file, items: { ...file.items, [ref]: seal(key, ref, secret.reveal()) } });
    });
  }

  async get(ref: string): Promise<Secret | null> {
    const file = await this.#read();
    const sealed = file.items[ref];
    if (sealed === undefined) return null;
    return new Secret(open(await this.#key(file), ref, sealed));
  }

  delete(ref: string): Promise<void> {
    return this.#serial(async () => {
      const file = await this.#read();
      const { [ref]: _gone, ...items } = file.items;
      await this.#write({ ...file, items });
    });
  }

  async has(ref: string): Promise<boolean> {
    return (await this.#read()).items[ref] !== undefined;
  }
}

function run(command: string, args: readonly string[], input?: string): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    const child = execFile(command, [...args], { encoding: 'utf8', timeout: 10_000 }, (error, stdout) => {
      const raw = error === null ? 0 : (error as { code?: unknown }).code;
      // A missing binary reports a string code (ENOENT): that is "no keychain", not "not found".
      const code = typeof raw === 'number' ? raw : typeof raw === 'string' ? 127 : 1;
      resolve({ code, stdout });
    });
    if (input !== undefined) child.stdin?.end(input);
  });
}

/**
 * The Linux Secret Service (GNOME Keyring, KWallet) through `secret-tool`; the secret travels on stdin only. `service`
 * is the keychain entry's service name, which the caller reads from the brand (no product name is baked in here).
 */
export class SecretToolVault implements CredentialVault {
  readonly #service: string;
  constructor(service: string) {
    this.#service = service;
  }
  async put(ref: string, secret: Secret): Promise<void> {
    const result = await run(
      'secret-tool',
      ['store', '--label', `${this.#service} ${ref}`, 'service', this.#service, 'ref', ref],
      secret.reveal(),
    );
    if (result.code !== 0) throw new Error('the keychain refused to store the credential');
  }
  async get(ref: string): Promise<Secret | null> {
    const result = await run('secret-tool', ['lookup', 'service', this.#service, 'ref', ref]);
    return result.code === 0 && result.stdout !== '' ? new Secret(result.stdout) : null;
  }
  async delete(ref: string): Promise<void> {
    await run('secret-tool', ['clear', 'service', this.#service, 'ref', ref]);
  }
  async has(ref: string): Promise<boolean> {
    return (await this.get(ref)) !== null;
  }
}

/** The keychain when this machine has a working one, else the encrypted file. */
export async function localVault(
  options: FileVaultOptions & { readonly service: string },
): Promise<{ readonly vault: CredentialVault; readonly kind: 'keychain' | 'file' }> {
  if (process.platform === 'linux' && process.env['DBUS_SESSION_BUS_ADDRESS'] !== undefined) {
    const probe = await run('secret-tool', ['lookup', 'service', options.service, 'ref', '__probe__']);
    // Exit 1 with no output is "not found" (a working keychain); a missing binary or a locked bus is another code.
    if (probe.code === 1 && probe.stdout === '')
      return { vault: new SecretToolVault(options.service), kind: 'keychain' };
  }
  return { vault: new FileVault(options), kind: 'file' };
}

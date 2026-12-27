/**
 * Signed install and self-update for workers (A3.4). A release is a folder of files plus `manifest.json` (what is in
 * it, each file's SHA-256 and size) and `manifest.sig` (an Ed25519 signature over the manifest's exact bytes). A
 * worker installs or updates only when:
 *   1. the signature verifies against a key it already trusts (pinned; never one the release names itself);
 *   2. the manifest is for this platform, and newer than what runs (no downgrade, no replay of an old release);
 *   3. every file's bytes match the manifest's hash and size, and no file path leaves the release folder.
 * It then stages the release in `releases/<version>/`, switches the `current` link in one rename, and keeps the
 * previous release for a rollback. A refused release changes nothing on disk outside its own staging folder.
 *
 * The key here is a DEV key pair (packaging/worker/README.md): the production release key and its ceremony are AR.7.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, readlink, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { base64url } from '../../../tool-host/src/wire/worker-auth.ts';

export interface ReleaseFile {
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
}

export interface ReleaseManifest {
  readonly format: 1;
  readonly name: 'cuck-worker';
  readonly version: string;
  /** `linux-x64`, `win32-x64`, `darwin-arm64`, … */
  readonly platform: string;
  readonly files: readonly ReleaseFile[];
  /** The file the service runs. */
  readonly entry: string;
  readonly issuedAt: string;
}

export class ReleaseRefused extends Error {
  override readonly name = 'ReleaseRefused';
}

/** `1.2.10` > `1.2.9`; numeric dotted versions only. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => v.split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  const [x, y] = [parse(a), parse(b)];
  if ([...x, ...y].some(Number.isNaN)) throw new ReleaseRefused(`not a release version: ${a} / ${b}`);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

const safePath = (rel: string): boolean =>
  rel !== '' && !path.isAbsolute(rel) && !rel.split(/[\\/]/).some((part) => part === '..' || part === '');

function parseManifest(bytes: Uint8Array): ReleaseManifest {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ReleaseRefused('the manifest is not JSON');
  }
  const m = value as Partial<ReleaseManifest>;
  if (
    m.format !== 1 ||
    m.name !== 'cuck-worker' ||
    typeof m.version !== 'string' ||
    typeof m.platform !== 'string' ||
    typeof m.entry !== 'string' ||
    typeof m.issuedAt !== 'string' ||
    !Array.isArray(m.files) ||
    !m.files.every(
      (file: Partial<ReleaseFile>) =>
        typeof file.path === 'string' &&
        safePath(file.path) &&
        typeof file.sha256 === 'string' &&
        /^[0-9a-f]{64}$/.test(file.sha256) &&
        typeof file.size === 'number' &&
        Number.isInteger(file.size) &&
        file.size >= 0,
    ) ||
    !m.files.some((file: ReleaseFile) => file.path === m.entry)
  )
    throw new ReleaseRefused('the manifest is malformed');
  compareVersions(m.version, '0');
  return m as ReleaseManifest;
}

/** Signs a manifest's bytes with a PKCS#8 Ed25519 key (packaging/worker/sign.ts). */
export async function signManifest(manifest: Uint8Array, privateKeyPkcs8: string): Promise<string> {
  const key = await webcrypto.subtle.importKey('pkcs8', base64url.decode(privateKeyPkcs8), { name: 'Ed25519' }, false, [
    'sign',
  ]);
  return base64url.encode(new Uint8Array(await webcrypto.subtle.sign({ name: 'Ed25519' }, key, manifest)));
}

/** Checks the signature against the trusted keys and the manifest's own rules; answers the manifest. */
export async function verifyRelease(
  manifestBytes: Uint8Array,
  signature: string,
  trustedKeys: readonly string[],
  expect: { readonly platform: string; readonly newerThan: string | null },
): Promise<ReleaseManifest> {
  let trusted = false;
  for (const raw of trustedKeys) {
    try {
      const key = await webcrypto.subtle.importKey('raw', base64url.decode(raw), { name: 'Ed25519' }, false, [
        'verify',
      ]);
      if (await webcrypto.subtle.verify({ name: 'Ed25519' }, key, base64url.decode(signature), manifestBytes))
        trusted = true;
    } catch {
      // A malformed key or signature verifies nothing.
    }
  }
  if (!trusted) throw new ReleaseRefused('the manifest is not signed by a trusted key');
  const manifest = parseManifest(manifestBytes);
  if (manifest.platform !== expect.platform)
    throw new ReleaseRefused(`the release is for ${manifest.platform}, this machine is ${expect.platform}`);
  if (expect.newerThan !== null && compareVersions(manifest.version, expect.newerThan) <= 0)
    throw new ReleaseRefused(`release ${manifest.version} is not newer than ${expect.newerThan}`);
  return manifest;
}

export interface ReleaseSource {
  readFile(rel: string): Promise<Uint8Array>;
}

/** A release folder on disk (or mounted) as a source. */
export const folderSource = (dir: string): ReleaseSource => ({ readFile: (rel) => readFile(path.join(dir, rel)) });

/**
 * Installs (or updates to) the release `source` holds into `installDir`: verify, stage, check every file, then switch
 * `current`. Answers the version now current.
 */
export async function installRelease(
  source: ReleaseSource,
  installDir: string,
  options: { readonly trustedKeys: readonly string[]; readonly platform: string },
): Promise<string> {
  const manifestBytes = await source.readFile('manifest.json');
  const signature = new TextDecoder().decode(await source.readFile('manifest.sig')).trim();
  const current = await currentVersion(installDir);
  const manifest = await verifyRelease(manifestBytes, signature, options.trustedKeys, {
    platform: options.platform,
    newerThan: current,
  });
  const releases = path.join(installDir, 'releases');
  const staging = path.join(releases, `.staging-${manifest.version}`);
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  try {
    for (const file of manifest.files) {
      const bytes = await source.readFile(file.path);
      const hash = createHash('sha256').update(bytes).digest('hex');
      if (bytes.length !== file.size || hash !== file.sha256)
        throw new ReleaseRefused(`${file.path} does not match the signed manifest`);
      const target = path.join(staging, file.path);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, bytes, { mode: file.path === manifest.entry ? 0o755 : 0o644 });
    }
    await writeFile(path.join(staging, 'manifest.json'), manifestBytes);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
  const final = path.join(releases, manifest.version);
  await rm(final, { recursive: true, force: true });
  await rename(staging, final);
  await switchCurrent(installDir, manifest.version);
  return manifest.version;
}

const WINDOWS = process.platform === 'win32';

/**
 * Points `current` at `releases/<version>`. POSIX: a new symlink renamed over the old one, one atomic step. Windows
 * cannot rename over an existing link (EPERM), so there it is a directory junction (no privilege needed) and two
 * renames: the old link aside to `.current-previous`, the new one in. A crash between them leaves no `current`, and
 * `currentVersion` then reads `.current-previous`, so the machine still knows what it runs.
 */
async function switchCurrent(installDir: string, version: string): Promise<void> {
  const link = path.join(installDir, 'current');
  const next = path.join(installDir, '.current-next');
  await rm(next, { force: true });
  // A junction's target must be absolute (Node would resolve a relative one against the cwd, not the link).
  if (WINDOWS) await symlink(path.resolve(installDir, 'releases', version), next, 'junction');
  else await symlink(path.join('releases', version), next);
  if (!WINDOWS) {
    await rename(next, link);
    return;
  }
  const previous = path.join(installDir, '.current-previous');
  await rm(previous, { force: true });
  await rename(link, previous).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  });
  await rename(next, link);
  await rm(previous, { force: true });
}

/** The version `current` points at (or, after a crash mid-switch on Windows, the one before), or null before the first install. */
export async function currentVersion(installDir: string): Promise<string | null> {
  for (const name of ['current', '.current-previous']) {
    try {
      return path.basename(await readlink(path.join(installDir, name)));
    } catch {
      // Not there: try the next.
    }
  }
  return null;
}

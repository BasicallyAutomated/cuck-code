/**
 * Signs a worker release (A3.4): writes `manifest.json` (every file's SHA-256 and size) and `manifest.sig` into the
 * release folder. The verifier and installer are packages/cli/src/worker/update.ts.
 *
 *   node packaging/worker/sign.ts dev-key [<dir>]                      a DEV key pair in <dir> (default .dev-keys/)
 *   node packaging/worker/sign.ts sign <releaseDir> --version 0.2.0 --platform linux-x64 --entry cuck.js \
 *        [--key .dev-keys/worker-release-dev.key]
 *
 * The dev key is for building and proving the mechanism only (.dev-keys/ is git-ignored). The production release
 * key, where it lives and who may sign, is AR.7 — never AutoHUB's agent key.
 */
import { createHash, webcrypto } from 'node:crypto';
import { ed25519Pair } from '../../packages/cli/src/worker/identity.ts';
import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { signManifest, type ReleaseManifest } from '../../packages/cli/src/worker/update.ts';
import { base64url } from '../../packages/tool-host/src/wire/worker-auth.ts';

async function files(dir: string, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (rel === 'manifest.json' || rel === 'manifest.sig') continue;
    if (entry.isDirectory()) out.push(...(await files(dir, rel)));
    else if (entry.isFile()) out.push(rel);
  }
  return out.sort();
}

export async function devKey(dir: string): Promise<{ readonly publicKey: string }> {
  const pair = await ed25519Pair();
  const publicKey = base64url.encode(new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey)));
  const privateKey = base64url.encode(new Uint8Array(await webcrypto.subtle.exportKey('pkcs8', pair.privateKey)));
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(path.join(dir, 'worker-release-dev.pub'), `${publicKey}\n`);
  await writeFile(path.join(dir, 'worker-release-dev.key'), `${privateKey}\n`, { mode: 0o600 });
  await chmod(path.join(dir, 'worker-release-dev.key'), 0o600);
  return { publicKey };
}

export async function signRelease(
  dir: string,
  options: {
    readonly version: string;
    readonly platform: string;
    readonly entry: string;
    readonly privateKey: string;
    readonly now?: Date;
  },
): Promise<ReleaseManifest> {
  const list = await Promise.all(
    (await files(dir)).map(async (rel) => {
      const bytes = await readFile(path.join(dir, rel));
      return { path: rel, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length };
    }),
  );
  const manifest: ReleaseManifest = {
    format: 1,
    name: 'cuck-worker',
    version: options.version,
    platform: options.platform,
    files: list,
    entry: options.entry,
    issuedAt: (options.now ?? new Date()).toISOString(),
  };
  const bytes = new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(path.join(dir, 'manifest.json'), bytes);
  await writeFile(path.join(dir, 'manifest.sig'), `${await signManifest(bytes, options.privateKey)}\n`);
  return manifest;
}

async function cli(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      version: { type: 'string' },
      platform: { type: 'string' },
      entry: { type: 'string' },
      key: { type: 'string', default: '.dev-keys/worker-release-dev.key' },
    },
  });
  const [command, dir] = positionals;
  if (command === 'dev-key') {
    const { publicKey } = await devKey(dir ?? '.dev-keys');
    process.stdout.write(`dev public key: ${publicKey}\n`);
    return;
  }
  if (command === 'sign' && dir !== undefined && values.version && values.platform && values.entry) {
    const privateKey = (await readFile(values.key, 'utf8')).trim();
    const manifest = await signRelease(dir, {
      version: values.version,
      platform: values.platform,
      entry: values.entry,
      privateKey,
    });
    process.stdout.write(`signed ${manifest.name} ${manifest.version} (${String(manifest.files.length)} files)\n`);
    return;
  }
  process.stderr.write('usage: sign.ts dev-key [<dir>] | sign <dir> --version V --platform P --entry FILE [--key K]\n');
  process.exitCode = 2;
}

if (import.meta.main) await cli(process.argv.slice(2));

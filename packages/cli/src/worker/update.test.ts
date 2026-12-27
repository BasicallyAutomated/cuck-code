/**
 * Signed install and self-update (A3.4), the mechanism against a dev key pair: a release signed with the trusted key
 * installs and then self-updates (the `current` link moves, the old release stays for a rollback); a tampered
 * manifest, a tampered file, a foreign key, a downgrade, a replay, another platform and a path escaping the release
 * are each refused, and a refusal leaves `current` where it was.
 */
import { mkdtemp, mkdir, readFile, readlink, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { devKey, signRelease } from '../../../../packaging/worker/sign.ts';
import { currentVersion, folderSource, installRelease, ReleaseRefused, signManifest } from './update.ts';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function temp(): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-release-')));
  dirs.push(dir);
  return dir;
}

async function keys(base: string) {
  const dir = path.join(base, 'keys');
  const { publicKey } = await devKey(dir);
  return { publicKey, privateKey: (await readFile(path.join(dir, 'worker-release-dev.key'), 'utf8')).trim() };
}

async function release(base: string, version: string, privateKey: string, platform = 'linux-x64'): Promise<string> {
  const dir = path.join(base, `release-${version}-${platform}`);
  await mkdir(path.join(dir, 'lib'), { recursive: true });
  await writeFile(path.join(dir, 'cuck.js'), `console.log('cuck worker ${version}');\n`);
  await writeFile(path.join(dir, 'lib', 'host.js'), `export const v = '${version}';\n`);
  await signRelease(dir, { version, platform, entry: 'cuck.js', privateKey });
  return dir;
}

describe('signed worker releases', () => {
  it('installs, self-updates, and refuses a downgrade or a replay', async () => {
    const base = await temp();
    const { publicKey, privateKey } = await keys(base);
    const install = path.join(base, 'install');
    const opts = { trustedKeys: [publicKey], platform: 'linux-x64' };
    expect(await installRelease(folderSource(await release(base, '0.1.0', privateKey)), install, opts)).toBe('0.1.0');
    expect(await readFile(path.join(install, 'current', 'cuck.js'), 'utf8')).toContain('0.1.0');
    expect(await installRelease(folderSource(await release(base, '0.2.0', privateKey)), install, opts)).toBe('0.2.0');
    // A relative symlink on POSIX; a junction (always absolute) on Windows.
    expect(path.resolve(install, await readlink(path.join(install, 'current')))).toBe(
      path.resolve(install, 'releases', '0.2.0'),
    );
    expect(await readFile(path.join(install, 'releases', '0.1.0', 'cuck.js'), 'utf8')).toContain('0.1.0');
    await expect(installRelease(folderSource(await release(base, '0.1.5', privateKey)), install, opts)).rejects.toThrow(
      /not newer/,
    );
    await expect(installRelease(folderSource(await release(base, '0.2.0', privateKey)), install, opts)).rejects.toThrow(
      /not newer/,
    );
    expect(await currentVersion(install)).toBe('0.2.0');
  });

  it('refuses a tampered manifest, a tampered file, a foreign key, another platform and an escaping path', async () => {
    const base = await temp();
    const { publicKey, privateKey } = await keys(base);
    const foreign = await keys(path.join(base, 'other'));
    const install = path.join(base, 'install');
    const opts = { trustedKeys: [publicKey], platform: 'linux-x64' };
    await installRelease(folderSource(await release(base, '1.0.0', privateKey)), install, opts);

    const manifestTampered = await release(base, '1.1.0', privateKey);
    const manifest = await readFile(path.join(manifestTampered, 'manifest.json'), 'utf8');
    await writeFile(path.join(manifestTampered, 'manifest.json'), manifest.replace('"1.1.0"', '"9.9.9"'));
    await expect(installRelease(folderSource(manifestTampered), install, opts)).rejects.toThrow(
      /not signed by a trusted key/,
    );

    const fileTampered = await release(base, '1.2.0', privateKey);
    await writeFile(path.join(fileTampered, 'lib', 'host.js'), 'export const evil = true;\n');
    await expect(installRelease(folderSource(fileTampered), install, opts)).rejects.toThrow(/does not match/);

    await expect(
      installRelease(folderSource(await release(base, '1.3.0', foreign.privateKey)), install, opts),
    ).rejects.toThrow(/not signed by a trusted key/);
    await expect(
      installRelease(folderSource(await release(base, '1.4.0', privateKey, 'win32-x64')), install, opts),
    ).rejects.toThrow(/for win32-x64/);

    const escaping = path.join(base, 'escaping');
    await mkdir(escaping);
    await writeFile(path.join(escaping, 'cuck.js'), 'x');
    const signed = await signRelease(escaping, {
      version: '1.5.0',
      platform: 'linux-x64',
      entry: 'cuck.js',
      privateKey,
    });
    const bad = { ...signed, files: [...signed.files, { path: '../outside.js', sha256: '0'.repeat(64), size: 0 }] };
    const bytes = new TextEncoder().encode(JSON.stringify(bad));
    await writeFile(path.join(escaping, 'manifest.json'), bytes);
    await writeFile(path.join(escaping, 'manifest.sig'), await signManifest(bytes, privateKey));
    await expect(installRelease(folderSource(escaping), install, opts)).rejects.toBeInstanceOf(ReleaseRefused);

    expect(await currentVersion(install)).toBe('1.0.0');
    expect(await readFile(path.join(install, 'current', 'lib', 'host.js'), 'utf8')).toContain('1.0.0');
  });
});

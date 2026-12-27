/**
 * `worker install` and `worker update` (A3.4) through `workerMain`, against a dev key: the first install
 * pins the key it is given, an update verifies against the pinned key only (a release signed by another key, or a
 * second key offered on the command line, is refused), a tampered release is refused, and nothing changes then.
 */
import { mkdtemp, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { devKey, signRelease } from '../../../../packaging/worker/sign.ts';
import { envName } from '../brand.ts';
import { attachTrustKey, workerMain } from './command.ts';
import { releasePlatform } from './release-command.ts';
import { currentVersion } from './update.ts';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function temp(): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-release-cmd-')));
  dirs.push(dir);
  return dir;
}

async function key(base: string, name: string) {
  const dir = path.join(base, name);
  const { publicKey } = await devKey(dir);
  return { publicKey, privateKey: (await readFile(path.join(dir, 'worker-release-dev.key'), 'utf8')).trim() };
}

async function release(base: string, version: string, privateKey: string): Promise<string> {
  const dir = path.join(base, `release-${version}-${String(Math.random()).slice(2, 8)}`);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'cuck.js'), `console.log('cuck worker ${version}');\n`);
  await signRelease(dir, { version, platform: releasePlatform(), entry: 'cuck.js', privateKey });
  return dir;
}

describe('worker install / update', () => {
  it('takes a release key that starts with a dash after --trust (base64url: one key in 64)', () => {
    expect(attachTrustKey(['install', 'r', '--trust', '-AbC_9', '--install-dir', 'd'])).toEqual([
      'install',
      'r',
      '--trust=-AbC_9',
      '--install-dir',
      'd',
    ]);
    expect(attachTrustKey(['update', 'r', '--trust=-x'])).toEqual(['update', 'r', '--trust=-x']);
  });

  it('pins the key at the first install, then updates only from a release that key signed', async () => {
    const base = await temp();
    const configDir = path.join(base, 'config');
    const env = { [envName('CONFIG_DIR')]: configDir, [envName('STATE_DIR')]: path.join(base, 'state') };
    const lines: string[] = [];
    const io = {
      env,
      stdout: { write: (text: string) => lines.push(text) },
      stderr: { write: (text: string) => lines.push(text) },
    };
    const installDir = path.join(base, 'install');
    const run = (...argv: string[]) => workerMain([...argv, '--install-dir', installDir], io);
    const real = await key(base, 'real');
    const other = await key(base, 'other');

    // Nothing pinned: an update has nothing to trust, and an install needs --trust.
    expect(await run('update', await release(base, '0.2.0', real.privateKey))).not.toBe(0);
    expect(await run('install', await release(base, '0.2.0', real.privateKey))).not.toBe(0);
    expect(await currentVersion(installDir)).toBeNull();

    expect(await run('install', await release(base, '0.2.0', real.privateKey), '--trust', real.publicKey)).toBe(0);
    expect(await currentVersion(installDir)).toBe('0.2.0');
    const keysFile = path.join(configDir, 'worker', 'release-keys.json');
    expect(JSON.parse(await readFile(keysFile, 'utf8'))).toEqual([real.publicKey]);
    if (process.platform !== 'win32') expect((await stat(keysFile)).mode & 0o777).toBe(0o600);

    // Another key's release, or another key offered on the command line: refused, nothing moves.
    expect(await run('update', await release(base, '0.3.0', other.privateKey))).not.toBe(0);
    expect(await run('update', await release(base, '0.3.0', other.privateKey), '--trust', other.publicKey)).not.toBe(0);
    // A tampered release (a file changed after signing): refused.
    const tampered = await release(base, '0.3.0', real.privateKey);
    await writeFile(path.join(tampered, 'cuck.js'), 'process.exit(66);\n');
    expect(await run('update', tampered)).not.toBe(0);
    expect(await currentVersion(installDir)).toBe('0.2.0');

    expect(await run('update', await release(base, '0.3.0', real.privateKey))).toBe(0);
    expect(await currentVersion(installDir)).toBe('0.3.0');
    expect(JSON.parse(await readFile(keysFile, 'utf8'))).toEqual([real.publicKey]);
  });

  it('takes a --trust key that begins with a dash (a base64url key does, about one time in 64)', async () => {
    const base = await temp();
    const env = {
      [envName('CONFIG_DIR')]: path.join(base, 'config'),
      [envName('STATE_DIR')]: path.join(base, 'state'),
    };
    const lines: string[] = [];
    const io = {
      env,
      stdout: { write: (text: string) => lines.push(text) },
      stderr: { write: (text: string) => lines.push(text) },
    };
    const real = await key(base, 'real');
    // A key offered with a dash in front, never the release's own: that key itself begins with a dash one time in
    // 64, and then replacing its first character changes nothing, so its second one changes instead.
    const dashed = real.publicKey.startsWith('-')
      ? `-${real.publicKey[1] === 'A' ? 'B' : 'A'}${real.publicKey.slice(2)}`
      : `-${real.publicKey.slice(1)}`;
    expect(dashed).not.toBe(real.publicKey);
    const installDir = path.join(base, 'install');
    const release1 = await release(base, '0.2.0', real.privateKey);
    // A key that is not the release's: refused as a wrong key, never as an unreadable command line.
    await expect(
      workerMain(['install', release1, '--trust', dashed, '--install-dir', installDir], io),
    ).resolves.not.toBe(0);
    expect(await currentVersion(installDir)).toBeNull();
  });
});

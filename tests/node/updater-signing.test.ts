/**
 * The desktop updater's signing in the bundle builds (docker/lib/updater-signing.sh, used by docker/lib/builder.sh
 * and docker/run.sh): with the key the build signs, without it an unsigned build turns the updater artifacts off,
 * and a release build (CC_RELEASE=1) refuses to start without the key, its password and a committed public key.
 * The scripts run for real; `docker`, `pnpm`, `rustc` and (where named) `node` are stubs that record their calls, so
 * nothing is built and no container starts. The key and password never appear in any output.
 */
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../../scripts/lib/paths.ts';

const KEY = 'test-only-updater-key-text';
const PASSWORD = 'not-the-real-password';
const UNSIGNED = '--config\n{"bundle":{"createUpdaterArtifacts":false}}\n';
const NODE_DIR = path.dirname(process.execPath);

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'updater-signing-'));
  dirs.push(dir);
  return dir;
}

/** A bin dir of stubs: each appends `<name> <args…>` to $STUB_LOG and exits with $STUB_EXIT_<name> (default 0). */
function stubs(names: readonly string[]): { bin: string; log: string } {
  const root = scratch();
  const bin = path.join(root, 'bin');
  mkdirSync(bin);
  const log = path.join(root, 'calls.log');
  writeFileSync(log, '');
  for (const name of names) {
    const file = path.join(bin, name);
    writeFileSync(file, `#!/bin/sh\necho "${name} $*" >>"$STUB_LOG"\nexit "\${STUB_EXIT_${name}:-0}"\n`);
    chmodSync(file, 0o755);
  }
  return { bin, log };
}

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function bash(args: readonly string[], env: Record<string, string>, bin?: string): Run {
  const result = spawnSync('/bin/bash', [...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    // Nothing inherited: a TAURI_SIGNING_* or CC_RELEASE of whoever runs the tests must not leak in.
    env: { PATH: [bin, NODE_DIR, '/usr/bin', '/bin'].filter(Boolean).join(':'), HOME: scratch(), ...env },
  });
  const run = { status: result.status, stdout: result.stdout, stderr: result.stderr };
  expect(`${run.stdout}${run.stderr}`).not.toContain(KEY);
  expect(`${run.stdout}${run.stderr}`).not.toContain(PASSWORD);
  return run;
}

const signingArgs = (env: Record<string, string>, bin?: string): Run =>
  bash(['-c', 'source docker/lib/updater-signing.sh && updater_signing_args'], env, bin);

describe('updater_signing_args', () => {
  it('without the key: an unsigned build, the updater artifacts turned off', () => {
    const run = signingArgs({});
    expect(run.status).toBe(0);
    expect(run.stdout).toBe(UNSIGNED);
    expect(run.stderr).toMatch(/unsigned build/);
  });

  it('a release build refuses to start without the key, or without its password', () => {
    const noKey = signingArgs({ CC_RELEASE: '1', TAURI_SIGNING_PRIVATE_KEY_PASSWORD: PASSWORD });
    expect(noKey.status).toBe(1);
    expect(noKey.stdout).toBe('');
    expect(noKey.stderr).toMatch(/CC_RELEASE=1.*TAURI_SIGNING_PRIVATE_KEY/);

    const noPassword = signingArgs({ CC_RELEASE: '1', TAURI_SIGNING_PRIVATE_KEY: KEY });
    expect(noPassword.status).toBe(1);
    expect(noPassword.stdout).toBe('');
    expect(noPassword.stderr).toMatch(/TAURI_SIGNING_PRIVATE_KEY_PASSWORD/);
  });

  it('with the key: checks the committed public key first, then lets the build sign', () => {
    const { bin, log } = stubs(['node']);
    const env = {
      CC_RELEASE: '1',
      TAURI_SIGNING_PRIVATE_KEY: KEY,
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '',
      STUB_LOG: log,
    };
    const signed = signingArgs(env, bin);
    expect(signed.status).toBe(0);
    expect(signed.stdout).toBe('');
    expect(readFileSync(log, 'utf8')).toBe('node scripts/updater-manifest.ts check-pubkey\n');

    const noPubkey = signingArgs({ ...env, STUB_EXIT_node: '1' }, bin);
    expect(noPubkey.status).toBe(1);
    expect(noPubkey.stdout).toBe('');
  });

  it('the committed tauri.conf.json passes the real public-key check', () => {
    const run = signingArgs({ TAURI_SIGNING_PRIVATE_KEY: KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: PASSWORD });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe('');
  });
});

describe('updater_collect', () => {
  function collect(withSig: boolean, env: Record<string, string> = {}) {
    const root = scratch();
    const bundleDir = path.join(root, 'bundle');
    const out = path.join(root, 'artifacts');
    mkdirSync(bundleDir);
    mkdirSync(out);
    const bundle = path.join(bundleDir, 'app_2.0.0_amd64.deb');
    writeFileSync(bundle, 'deb');
    if (withSig) writeFileSync(`${bundle}.sig`, 'c2ln');
    for (const old of ['app_1.0.0_amd64.deb', 'app_1.0.0_amd64.deb.sig', 'notes.txt']) {
      writeFileSync(path.join(out, old), 'old');
    }
    const run = bash(
      ['-c', 'source docker/lib/updater-signing.sh && updater_collect "$1" "$2"', 'x', bundle, out],
      env,
    );
    return { run, files: readdirSync(out).sort() };
  }

  it('replaces the previous bundle and signature with the new pair, leaving other files', () => {
    const { run, files } = collect(true);
    expect(run.status).toBe(0);
    expect(files).toEqual(['app_2.0.0_amd64.deb', 'app_2.0.0_amd64.deb.sig', 'notes.txt']);
  });

  it('an unsigned bundle is collected alone; a release build fails on it', () => {
    const unsigned = collect(false);
    expect(unsigned.run.status).toBe(0);
    expect(unsigned.files).toEqual(['app_2.0.0_amd64.deb', 'notes.txt']);

    const release = collect(false, { CC_RELEASE: '1' });
    expect(release.run.status).toBe(1);
    expect(release.run.stderr).toMatch(/without its updater signature/);
  });
});

describe('docker/lib/builder.sh', () => {
  const brand = { BRAND_BINARY: 'app', BRAND_PKG_NAME: 'app', CARGO_TARGET_DIR: path.join(os.tmpdir(), 'nope') };

  it('a release build-deb without the key stops before anything is built', () => {
    const { bin, log } = stubs(['pnpm', 'rustc', 'dpkg-deb']);
    const run = bash(['docker/lib/builder.sh', 'build-deb'], { ...brand, CC_RELEASE: '1', STUB_LOG: log }, bin);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/TAURI_SIGNING_PRIVATE_KEY/);
    expect(readFileSync(log, 'utf8')).toBe('');
  });

  it('a release build is never the smoke profile', () => {
    const { bin, log } = stubs(['pnpm', 'rustc']);
    const env = { ...brand, CC_RELEASE: '1', TAURI_SIGNING_PRIVATE_KEY: KEY, STUB_LOG: log };
    const run = bash(['docker/lib/builder.sh', 'build-deb', '--profile', 'smoke'], env, bin);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/CC_RELEASE=1\) is --profile release/);
    expect(readFileSync(log, 'utf8')).toBe('');
  });
});

describe('docker/run.sh', () => {
  it('a release build without the key is refused before any image or container', () => {
    const { bin, log } = stubs(['docker']);
    const run = bash(['docker/run.sh', 'build-deb'], { CC_RELEASE: '1', STUB_LOG: log }, bin);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/not starting the build/);
    expect(readFileSync(log, 'utf8')).toBe('');
  });

  it('reads a key file and hands key and password to the container by name only', () => {
    const { bin, log } = stubs(['docker']);
    // The stub also records what the container would receive.
    const seen = path.join(path.dirname(log), 'env.txt');
    writeFileSync(
      path.join(bin, 'docker'),
      `#!/bin/sh\necho "docker $*" >>"$STUB_LOG"\nif [ "$1" = run ]; then printf '%s|%s' "$TAURI_SIGNING_PRIVATE_KEY" "$TAURI_SIGNING_PRIVATE_KEY_PASSWORD" >"${seen}"; fi\n`,
    );
    const keyFile = path.join(path.dirname(log), 'release.key');
    writeFileSync(keyFile, KEY);
    const run = bash(
      ['docker/run.sh', 'build-deb'],
      {
        CC_RELEASE: '1',
        TAURI_SIGNING_PRIVATE_KEY: keyFile,
        TAURI_SIGNING_PRIVATE_KEY_PASSWORD: PASSWORD,
        APP_BUILDERS_CACHE: scratch(),
        STUB_LOG: log,
      },
      bin,
    );
    expect(run.status, run.stderr).toBe(0);
    const calls = readFileSync(log, 'utf8');
    expect(calls).not.toContain(KEY);
    expect(calls).not.toContain(PASSWORD);
    const dockerRun = calls.split('\n').find((line) => line.startsWith('docker run '));
    expect(dockerRun).toContain(
      '--env TAURI_SIGNING_PRIVATE_KEY --env TAURI_SIGNING_PRIVATE_KEY_PASSWORD --env CC_RELEASE=1',
    );
    expect(existsSync(seen)).toBe(true);
    expect(readFileSync(seen, 'utf8')).toBe(`${KEY}|${PASSWORD}`);
  });
});

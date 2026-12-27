import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ALLOW_FILE, base64Prefix, checkSecrets, scanPath, scanText } from './check-secrets.ts';

// Fixtures are assembled at run time, so this file never holds what it looks for.
const dashes = '-'.repeat(5);
const fake = {
  pem: `${dashes}BEGIN RSA PRIVATE KEY${dashes}`,
  openssh: `${dashes}BEGIN OPENSSH PRIVATE KEY${dashes}`,
  minisign: ['untrusted comment: rsign', 'encrypted secret key'].join(' '),
  aws: `AKIA${'Q'.repeat(16)}`,
  github: `ghp_${'a1'.repeat(18)}`,
  stripe: `sk_live_${'x'.repeat(24)}`,
  anthropic: `sk-ant-api03-${'b'.repeat(90)}`,
};

const rulesOf = (text: string) => scanText('f.ts', text).map((finding) => finding.rule);

describe('check-secrets', () => {
  it('finds private keys, plain and as the Tauri signer writes them (base64)', () => {
    expect(rulesOf(fake.pem)).toEqual(['private-key']);
    expect(rulesOf(fake.openssh)).toEqual(['private-key']);
    expect(rulesOf(fake.minisign)).toEqual(['minisign-secret-key']);
    const tauriKeyFile = Buffer.from(`${fake.minisign}\nRWRTY0Iy\n`).toString('base64');
    expect(rulesOf(tauriKeyFile)).toEqual(['minisign-secret-key']);
  });

  it('leaves the updater PUBLIC key alone (it belongs in tauri.conf.json)', () => {
    const publicKey = Buffer.from('untrusted comment: minisign public key: 1234ABCD\nRWQ\n').toString('base64');
    expect(rulesOf(publicKey)).toEqual([]);
  });

  it('finds tokens with a fixed shape, with the line number', () => {
    expect(rulesOf(fake.aws)).toEqual(['aws-access-key']);
    expect(rulesOf(`token = "${fake.github}"`)).toEqual(['github-token']);
    expect(rulesOf(fake.stripe)).toEqual(['stripe-secret']);
    expect(rulesOf(fake.anthropic)).toEqual(['anthropic-key']);
    expect(scanText('a.ts', `ok\nok\n${fake.aws}`)[0]?.line).toBe(3);
  });

  it('ignores look-alikes', () => {
    expect(rulesOf('const AKIA = 1; // sk_test_123 ghp_short')).toEqual([]);
    expect(rulesOf(`${dashes}BEGIN PUBLIC KEY${dashes}`)).toEqual([]);
  });

  it('flags files that only hold secrets, but not their examples', () => {
    expect(scanPath('.env').map((finding) => finding.rule)).toEqual(['env-file']);
    expect(scanPath('apps/.env.production').map((finding) => finding.rule)).toEqual(['env-file']);
    expect(scanPath('.env.example')).toEqual([]);
    expect(scanPath('android/release.keystore').map((finding) => finding.rule)).toEqual(['key-file']);
    expect(scanPath('certs/server.pem').map((finding) => finding.rule)).toEqual(['key-file']);
  });

  it('builds base64 prefixes from whole 3-byte groups only', () => {
    expect(base64Prefix('abcd')).toBe(Buffer.from('abc').toString('base64'));
  });

  describe('in a repository', () => {
    let dir = '';
    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    const repo = (files: Readonly<Record<string, string>>): string => {
      dir = mkdtempSync(path.join(os.tmpdir(), 'check-secrets-'));
      execFileSync('git', ['init', '-q'], { cwd: dir });
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        writeFileSync(path.join(dir, file), text);
      }
      return dir;
    };

    it('scans tracked and untracked files, skips ignored ones, and honours the allowlist', () => {
      const root = repo({
        '.gitignore': 'ignored/\n',
        'src/a.ts': fake.aws,
        'ignored/b.ts': fake.aws,
        'docs/c.md': fake.stripe,
        [ALLOW_FILE]: JSON.stringify([
          { path: 'docs/', rule: 'stripe-secret', reason: 'a documented example of a revoked key' },
        ]),
      });
      const { findings } = checkSecrets(root);
      expect(findings.map((finding) => `${finding.file}:${finding.rule}`)).toEqual(['src/a.ts:aws-access-key']);
    });

    it('refuses an allowlist entry without a reason', () => {
      const root = repo({ [ALLOW_FILE]: JSON.stringify([{ path: 'x', rule: 'aws-access-key', reason: '' }]) });
      expect(() => checkSecrets(root)).toThrow(/reason/);
    });
  });
});

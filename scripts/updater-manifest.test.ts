import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildManifest, channelOfTag, configuredPubkey } from './updater-manifest.ts';
import { REPO_ROOT } from './lib/paths.ts';

const BASE = 'https://github.com/acme/app/releases/download/v2.5.0/';
const sigs: Record<string, string> = {
  'Chat App.app.tar.gz.sig': 'c2lnLW1hYw==\n',
  'Chat App_2.5.0_x64-setup.exe.sig': 'c2lnLW5zaXM=',
  'Chat App_2.5.0_x64_en-US.msi.sig': 'c2lnLW1zaQ==',
};
const files = [
  'Chat App.app.tar.gz',
  'Chat App_2.5.0_x64-setup.exe',
  'Chat App_2.5.0_x64_en-US.msi',
  'SHA256SUMS',
  ...Object.keys(sigs),
];
const build = (names: readonly string[] = files) =>
  buildManifest({
    files: names,
    readSignature: (file) => sigs[file] ?? '',
    version: 'v2.5.0',
    baseUrl: BASE,
    notes: 'Faster search.',
    pubDate: '2026-10-16T12:00:00Z',
  });

describe('buildManifest', () => {
  it('maps every signed artifact to the updater targets it serves', () => {
    const manifest = build();
    expect(manifest.version).toBe('2.5.0');
    expect(manifest.notes).toBe('Faster search.');
    expect(manifest.pub_date).toBe('2026-10-16T12:00:00Z');
    expect(Object.keys(manifest.platforms).sort()).toEqual([
      'darwin-aarch64',
      'darwin-x86_64',
      'windows-x86_64',
      'windows-x86_64-msi',
      'windows-x86_64-nsis',
    ]);
    expect(manifest.platforms['darwin-aarch64']).toEqual({
      signature: 'c2lnLW1hYw==',
      url: 'https://github.com/acme/app/releases/download/v2.5.0/Chat%20App.app.tar.gz',
    });
    expect(manifest.platforms['windows-x86_64']?.signature).toBe('c2lnLW5zaXM=');
  });

  it('refuses a release with nothing signed, a signature without its artifact, or an unknown artifact', () => {
    expect(() => build(['Chat App_2.5.0_x64-setup.exe'])).toThrow(/no signed updater artifacts/);
    expect(() => build(['Chat App.app.tar.gz.sig'])).toThrow(/is missing/);
    expect(() => build(['notes.txt', 'notes.txt.sig'])).toThrow(/no updater target/);
  });
});

describe('channelOfTag', () => {
  it('publishes pre-releases to beta and releases to stable', () => {
    expect(channelOfTag('v2.5.0')).toBe('stable');
    expect(channelOfTag('v2.5.0-beta.1')).toBe('beta');
    expect(channelOfTag('2.5.0-rc.2')).toBe('beta');
  });
});

describe('configuredPubkey', () => {
  it('reads plugins.updater.pubkey (the committed key: a minisign public key, base64)', () => {
    const committed = configuredPubkey(readFileSync(path.join(REPO_ROOT, 'src-tauri/tauri.conf.json'), 'utf8'));
    expect(committed).not.toBe('');
    expect(Buffer.from(committed, 'base64').toString('utf8')).toMatch(/^untrusted comment: minisign public key/);
    expect(configuredPubkey('{"plugins":{"updater":{"pubkey":" KEY "}}}')).toBe('KEY');
    expect(configuredPubkey('{}')).toBe('');
  });
});

/**
 * The desktop release's publish folder (scripts/release-desktop.ts) and the signature check it runs first
 * (scripts/lib/minisign.ts), over real minisign signatures made here with a throwaway Ed25519 key in the format
 * `tauri build` writes (base64 of the signature file, `version:` in the trusted comment).
 */
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parsePublicKey, verifySignature } from './lib/minisign.ts';
import { REPO_ROOT } from './lib/paths.ts';
import { channelsOf, feedUrl, layOutRelease, type ReleaseInput } from './release-desktop.ts';
import { configuredPubkey } from './updater-manifest.ts';

const FEED = 'https://updates.example.com/updates/desktop/{{channel}}/latest.json';
const b64 = (text: string): string => Buffer.from(text).toString('base64');

/** A minisign key pair as Tauri stores it: the public key base64'd, a signer writing `.sig` files' text. */
function keyPair(keyId = Buffer.from('0123456789abcdef', 'hex')) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const x = Buffer.from(publicKey.export({ format: 'jwk' }).x ?? '', 'base64url');
  const pubkey = b64(
    `untrusted comment: minisign public key\n${Buffer.concat([Buffer.from('Ed'), keyId, x]).toString('base64')}\n`,
  );
  const signFile = (data: Buffer, trusted: string, algorithm: 'ED' | 'Ed' = 'ED'): string => {
    const signed = algorithm === 'ED' ? createHash('blake2b512').update(data).digest() : data;
    const signature = sign(null, signed, privateKey);
    const box = Buffer.concat([Buffer.from(algorithm), keyId, signature]).toString('base64');
    const global = sign(null, Buffer.concat([signature, Buffer.from(trusted)]), privateKey).toString('base64');
    return b64(`untrusted comment: signature from tauri secret key\n${box}\ntrusted comment: ${trusted}\n${global}\n`);
  };
  return { pubkey, signFile };
}

const trusted = (file: string, version: string): string => `timestamp:1765100000\tfile:${file}\tversion:${version}`;

describe('minisign signatures', () => {
  const { pubkey, signFile } = keyPair();
  const key = parsePublicKey(pubkey);
  const data = Buffer.from('installer bytes');

  it('verifies a prehashed and a plain signature, and reads the trusted comment', () => {
    for (const algorithm of ['ED', 'Ed'] as const) {
      const verified = verifySignature(key, signFile(data, trusted('a.deb', '2.5.0'), algorithm), data);
      expect(verified.keyId).toBe('EFCDAB8967452301');
      expect(verified.trusted).toEqual({ timestamp: '1765100000', file: 'a.deb', version: '2.5.0' });
    }
  });

  it('refuses another key, a forged key id, a changed file and a changed trusted comment', () => {
    const other = keyPair(Buffer.from('1111111111111111', 'hex'));
    expect(() => verifySignature(key, other.signFile(data, trusted('a.deb', '2.5.0')), data)).toThrow(
      /signed with key 1111111111111111, but the app trusts key EFCDAB8967452301/,
    );
    const forged = keyPair();
    expect(() => verifySignature(key, forged.signFile(data, trusted('a.deb', '2.5.0')), data)).toThrow(
      /does not match the file/,
    );
    const signature = signFile(data, trusted('a.deb', '2.5.0'));
    expect(() => verifySignature(key, signature, Buffer.from('installer bytes!'))).toThrow(/does not match the file/);
    const text = Buffer.from(signature, 'base64').toString('utf8').replace('version:2.5.0', 'version:9.9.9');
    expect(() => verifySignature(key, b64(text), data)).toThrow(/trusted comment does not match/);
    expect(() => verifySignature(key, b64('not a signature'), data)).toThrow(/not a base64 minisign file/);
  });

  it('reads the committed public key: the release key 9F2E35C223893138', () => {
    const committed = configuredPubkey(readFileSync(path.join(REPO_ROOT, 'src-tauri/tauri.conf.json'), 'utf8'));
    expect(parsePublicKey(committed).keyId).toBe('9F2E35C223893138');
  });
});

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const INSTALLERS = {
  linux: 'app_VERSION_amd64.deb',
  rpm: 'app-VERSION-1.x86_64.rpm',
  windows: 'App Name_VERSION_x64-setup.exe',
} as const;

type Change = (dir: string, name: string, keys: ReturnType<typeof keyPair>) => void;

/** artifacts/{linux,rpm,windows} as the release builds leave them, each installer signed for `version`. */
function artifacts(version: string, change: Change = () => undefined) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'release-desktop-'));
  dirs.push(root);
  const keys = keyPair();
  const artifactDirs: string[] = [];
  for (const [kind, pattern] of Object.entries(INSTALLERS)) {
    const dir = path.join(root, 'artifacts', kind);
    mkdirSync(dir, { recursive: true });
    artifactDirs.push(dir);
    const name = pattern.replace('VERSION', version);
    const bytes = Buffer.from(`${kind} ${version}`);
    writeFileSync(path.join(dir, name), bytes);
    writeFileSync(path.join(dir, `${name}.sig`), keys.signFile(bytes, trusted(name, version)));
    change(dir, name, keys);
  }
  const input: ReleaseInput = {
    version,
    artifactDirs,
    outDir: path.join(root, 'out'),
    feed: FEED,
    pubkey: keys.pubkey,
    notes: 'Faster search.',
    pubDate: '2026-12-07T12:00:00Z',
  };
  return { input };
}

const read = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));

describe('the publish folder', () => {
  it('a release goes to stable and beta: the installers under <version>/, latest.json pointing at them', () => {
    const { input } = artifacts('2.5.0');
    const releases = layOutRelease(input);
    expect(releases.map((release) => [release.channel, release.feedUrl, release.baseUrl])).toEqual([
      [
        'stable',
        'https://updates.example.com/updates/desktop/stable/latest.json',
        'https://updates.example.com/updates/desktop/stable/2.5.0/',
      ],
      [
        'beta',
        'https://updates.example.com/updates/desktop/beta/latest.json',
        'https://updates.example.com/updates/desktop/beta/2.5.0/',
      ],
    ]);
    const desktop = path.join(input.outDir, 'updates', 'desktop');
    expect(readdirSync(desktop).sort()).toEqual(['beta', 'stable']);
    for (const channel of ['stable', 'beta']) {
      expect(readdirSync(path.join(desktop, channel)).sort()).toEqual(['2.5.0', 'latest.json']);
      expect(readdirSync(path.join(desktop, channel, '2.5.0')).sort()).toEqual([
        'App Name_2.5.0_x64-setup.exe',
        'app-2.5.0-1.x86_64.rpm',
        'app_2.5.0_amd64.deb',
      ]);
      const base = `https://updates.example.com/updates/desktop/${channel}/2.5.0`;
      const sig = (dir: string, name: string): string =>
        readFileSync(path.join(path.dirname(input.outDir), 'artifacts', dir, `${name}.sig`), 'utf8');
      expect(read(path.join(desktop, channel, 'latest.json'))).toEqual({
        version: '2.5.0',
        notes: 'Faster search.',
        pub_date: '2026-12-07T12:00:00Z',
        platforms: {
          'linux-x86_64-deb': { signature: sig('linux', 'app_2.5.0_amd64.deb'), url: `${base}/app_2.5.0_amd64.deb` },
          'linux-x86_64-rpm': {
            signature: sig('rpm', 'app-2.5.0-1.x86_64.rpm'),
            url: `${base}/app-2.5.0-1.x86_64.rpm`,
          },
          'windows-x86_64': {
            signature: sig('windows', 'App Name_2.5.0_x64-setup.exe'),
            url: `${base}/App%20Name_2.5.0_x64-setup.exe`,
          },
          'windows-x86_64-nsis': {
            signature: sig('windows', 'App Name_2.5.0_x64-setup.exe'),
            url: `${base}/App%20Name_2.5.0_x64-setup.exe`,
          },
        },
      });
    }
    expect(readFileSync(path.join(desktop, 'beta', '2.5.0', 'app_2.5.0_amd64.deb'), 'utf8')).toBe('linux 2.5.0');
  });

  it('a pre-release goes to beta only', () => {
    const { input } = artifacts('2.6.0-beta.1');
    expect(layOutRelease(input).map((release) => release.channel)).toEqual(['beta']);
    expect(readdirSync(path.join(input.outDir, 'updates', 'desktop'))).toEqual(['beta']);
    expect(channelsOf('v2.6.0')).toEqual(['stable', 'beta']);
  });

  it('the committed feed: cuckcode.app, one folder per channel and version', () => {
    const conf = JSON.parse(readFileSync(path.join(REPO_ROOT, 'src-tauri/tauri.conf.json'), 'utf8')) as {
      plugins: { updater: { endpoints: string[] } };
    };
    const [feed = ''] = conf.plugins.updater.endpoints;
    expect(feedUrl(feed, 'stable').href).toBe('https://cuckcode.app/updates/desktop/stable/latest.json');
    expect(new URL('0.1.0/', feedUrl(feed, 'beta')).href).toBe('https://cuckcode.app/updates/desktop/beta/0.1.0/');
    expect(() => feedUrl('https://updates.example.com/latest.json', 'stable')).toThrow(/\{\{channel\}\}/);
  });

  const signAgain = (
    dir: string,
    name: string,
    signFile: (data: Buffer, trusted: string) => string,
    version: string,
  ) => {
    writeFileSync(path.join(dir, `${name}.sig`), signFile(readFileSync(path.join(dir, name)), trusted(name, version)));
  };
  const refusals: readonly [string, Change, RegExp][] = [
    [
      'an unsigned installer',
      (dir, name) => {
        if (name.endsWith('.rpm')) rmSync(path.join(dir, `${name}.sig`));
      },
      /app-2\.5\.0-1\.x86_64\.rpm: unsigned/,
    ],
    [
      'a signature by another key',
      (dir, name) => {
        if (name.endsWith('.deb')) signAgain(dir, name, keyPair(Buffer.alloc(8, 7)).signFile, '2.5.0');
      },
      /app_2\.5\.0_amd64\.deb: signed with key 0707070707070707/,
    ],
    [
      'a build signed for another version (a stale build)',
      (dir, name, keys) => {
        if (name.endsWith('.deb')) signAgain(dir, name, keys.signFile, '2.4.0');
      },
      /app_2\.5\.0_amd64\.deb: its signature binds version 2\.4\.0, not 2\.5\.0/,
    ],
    [
      'a changed installer',
      (dir, name) => {
        if (name.endsWith('.exe')) writeFileSync(path.join(dir, name), 'tampered');
      },
      /x64-setup\.exe: the signature does not match the file/,
    ],
    [
      'a platform missing',
      (dir, name) => {
        if (!name.endsWith('.rpm')) return;
        rmSync(path.join(dir, name));
        rmSync(path.join(dir, `${name}.sig`));
      },
      /no installer for linux-x86_64-rpm/,
    ],
  ];

  for (const [what, change, message] of refusals) {
    it(`refuses ${what}, writing nothing`, () => {
      const { input } = artifacts('2.5.0', change);
      expect(() => layOutRelease(input)).toThrow(message);
      expect(existsSync(input.outDir)).toBe(false);
    });
  }
});

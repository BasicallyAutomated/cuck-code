/**
 * The Node runtime the desktop app ships as its engine's `externalBin` (docs/architecture/local-mode.md › The release
 * bundle): ONE pinned version, the engine's runtime, each archive
 * checked against the SHA-256 that nodejs.org published for it (SHASUMS256.txt of that release, copied here: a
 * changed archive fails the build rather than shipping).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipEntries } from './zip.ts';

export const NODE_VERSION = '24.18.1';

/** nodejs.org's SHA-256 of each archive of NODE_VERSION (from its SHASUMS256.txt). */
export const NODE_ARCHIVES = {
  'linux-x64': { file: 'tar.gz', sha256: '9f5eb6ac21845a66c493c91a253b1da32fd684e89e9b7202d4936982336be4ca' },
  'linux-arm64': { file: 'tar.gz', sha256: 'df224555a083b918e46260cc969838501b9f9a87140c1195e5b9597b56d5dae2' },
  'darwin-x64': { file: 'tar.gz', sha256: '6fb20fceacbb157c2f95825b80df4a454a0f6d81cdcd7bb81eeae9147e0e76ec' },
  'darwin-arm64': { file: 'tar.gz', sha256: 'eb02f7fab96d3d67de40c5ec8566096fcb4c2026728787683ae5a97eb612b941' },
  'win-x64': { file: 'zip', sha256: 'ec56b84a7551893ab2324ebdfdc4ab974a63b4781162600b68a1293cc3e53765' },
  'win-arm64': { file: 'zip', sha256: 'ffbc7d3e1baf6804f7431ff94f19b9a885a650568c93ea4ccb1bb0038f6af825' },
} as const;

export type NodePlatform = keyof typeof NODE_ARCHIVES;

/** Rust target triple (what Tauri names an externalBin by) → the Node archives it is made of. */
export const TARGETS: Readonly<Record<string, readonly NodePlatform[]>> = {
  'x86_64-unknown-linux-gnu': ['linux-x64'],
  'aarch64-unknown-linux-gnu': ['linux-arm64'],
  'x86_64-apple-darwin': ['darwin-x64'],
  'aarch64-apple-darwin': ['darwin-arm64'],
  // Tauri's universal macOS build wants one fat binary: both archs, joined with lipo.
  'universal-apple-darwin': ['darwin-x64', 'darwin-arm64'],
  'x86_64-pc-windows-msvc': ['win-x64'],
  'aarch64-pc-windows-msvc': ['win-arm64'],
};

export function archiveName(platform: NodePlatform): string {
  return `node-v${NODE_VERSION}-${platform}.${NODE_ARCHIVES[platform].file}`;
}

export function sha256(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** The archive, from the cache or nodejs.org, refused unless its SHA-256 is the pinned one. */
export async function fetchArchive(platform: NodePlatform, cacheDir: string): Promise<Buffer> {
  const name = archiveName(platform);
  const cached = join(cacheDir, name);
  const expected = NODE_ARCHIVES[platform].sha256;
  if (existsSync(cached)) {
    const data = readFileSync(cached);
    if (sha256(data) === expected) return data;
    rmSync(cached);
  }
  const response = await fetch(`https://nodejs.org/dist/v${NODE_VERSION}/${name}`);
  if (!response.ok) throw new Error(`${name}: HTTP ${String(response.status)}`);
  const data = Buffer.from(await response.arrayBuffer());
  const actual = sha256(data);
  if (actual !== expected) throw new Error(`${name}: SHA-256 ${actual}, expected the pinned ${expected}`);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(cached, data);
  return data;
}

/** The node binary and Node's licence out of one archive. */
export function extractNode(platform: NodePlatform, archive: Buffer): { binary: Buffer; license: Buffer } {
  const folder = `node-v${NODE_VERSION}-${platform}`;
  if (NODE_ARCHIVES[platform].file === 'zip') {
    const entries = zipEntries(archive, [`${folder}/node.exe`, `${folder}/LICENSE`]);
    const binary = entries.get(`${folder}/node.exe`);
    const license = entries.get(`${folder}/LICENSE`);
    if (!binary || !license) throw new Error(`${archiveName(platform)}: node.exe or LICENSE missing`);
    return { binary, license };
  }
  const scratch = mkdtempSync(join(tmpdir(), 'engine-node-'));
  try {
    const tarball = join(scratch, archiveName(platform));
    writeFileSync(tarball, archive);
    execFileSync('tar', ['-xzf', tarball, '-C', scratch, `${folder}/bin/node`, `${folder}/LICENSE`]);
    return {
      binary: readFileSync(join(scratch, folder, 'bin', 'node')),
      license: readFileSync(join(scratch, folder, 'LICENSE')),
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Writes the externalBin for `triple` to `path` (one archive, or lipo over both macOS archs); returns the licence. */
export async function writeNodeFor(triple: string, path: string, cacheDir: string): Promise<Buffer> {
  const platforms = TARGETS[triple];
  if (!platforms) throw new Error(`no Node runtime for target ${triple} (known: ${Object.keys(TARGETS).join(', ')})`);
  const parts = await Promise.all(
    platforms.map(async (platform) => extractNode(platform, await fetchArchive(platform, cacheDir))),
  );
  const [first] = parts;
  if (!first) throw new Error(`no Node runtime for target ${triple}`);
  if (parts.length === 1) writeFileSync(path, first.binary);
  else {
    const scratch = mkdtempSync(join(tmpdir(), 'engine-lipo-'));
    try {
      const inputs = parts.map((part, index) => {
        const file = join(scratch, `node-${String(index)}`);
        writeFileSync(file, part.binary);
        return file;
      });
      execFileSync('lipo', ['-create', ...inputs, '-output', path]);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  if (!triple.includes('windows')) chmodSync(path, 0o755);
  return first.license;
}

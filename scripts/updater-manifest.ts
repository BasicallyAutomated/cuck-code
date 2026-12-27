/**
 * The desktop updater's release manifest (`latest.json`, the static format tauri-plugin-updater reads) from a
 * directory of release bundles and their `.sig` files, and the CI guard that a signing key is never used while
 * the app carries no public key (docs/recipes/ship-desktop-updates.md).
 *
 * Usage:
 *   node scripts/updater-manifest.ts manifest --dir <bundles> --version <x.y.z> --base-url <url> [--notes <text>]
 *                                             [--pub-date <rfc3339>] [--out <file>]
 *     Every `<artifact>.sig` in <dir> becomes a platform entry: `.app.tar.gz` (universal) → darwin-aarch64 and
 *     darwin-x86_64; NSIS `-setup.exe` → windows-x86_64 (and windows-x86_64-nsis); `.msi` → windows-x86_64-msi;
 *     `.AppImage` → linux-x86_64 (and linux-x86_64-appimage); `.deb` → linux-x86_64-deb; `.rpm` → linux-x86_64-rpm.
 *     The download URL is <base-url>/<file>. Fails when nothing is signed.
 *   node scripts/updater-manifest.ts channel <tag>
 *     Prints the channel a release tag publishes to: `beta` for a pre-release (`v1.2.0-beta.1`), else `stable`.
 *   node scripts/updater-manifest.ts check-pubkey
 *     Fails when src-tauri/tauri.conf.json `plugins.updater.pubkey` is empty (signed updates nobody could verify).
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/paths.ts';

/** Which updater targets an artifact serves, by its file name. Universal macOS serves both architectures. */
const TARGETS: readonly { readonly suffix: string; readonly targets: readonly string[] }[] = [
  { suffix: '.app.tar.gz', targets: ['darwin-aarch64', 'darwin-x86_64'] },
  { suffix: '-setup.exe', targets: ['windows-x86_64', 'windows-x86_64-nsis'] },
  { suffix: '.msi', targets: ['windows-x86_64-msi'] },
  { suffix: '.AppImage', targets: ['linux-x86_64', 'linux-x86_64-appimage'] },
  { suffix: '.deb', targets: ['linux-x86_64-deb'] },
  { suffix: '.rpm', targets: ['linux-x86_64-rpm'] },
];

export interface PlatformEntry {
  readonly signature: string;
  readonly url: string;
}

export interface UpdaterManifest {
  readonly version: string;
  readonly notes: string;
  readonly pub_date: string;
  readonly platforms: Readonly<Record<string, PlatformEntry>>;
}

export interface ManifestInput {
  /** File names in the bundle directory. */
  readonly files: readonly string[];
  readonly readSignature: (file: string) => string;
  readonly version: string;
  readonly baseUrl: string;
  readonly notes?: string;
  readonly pubDate: string;
}

export function buildManifest(input: ManifestInput): UpdaterManifest {
  const platforms: Record<string, PlatformEntry> = {};
  const base = input.baseUrl.replace(/\/+$/, '');
  for (const sig of input.files.filter((file) => file.endsWith('.sig')).sort()) {
    const artifact = sig.slice(0, -'.sig'.length);
    const kind = TARGETS.find(({ suffix }) => artifact.endsWith(suffix));
    if (kind === undefined) throw new Error(`${sig}: no updater target for this kind of artifact`);
    if (!input.files.includes(artifact)) throw new Error(`${sig}: its artifact ${artifact} is missing`);
    for (const target of kind.targets) {
      if (target in platforms) throw new Error(`${sig}: a second artifact for ${target}`);
      platforms[target] = {
        signature: input.readSignature(sig).trim(),
        url: `${base}/${encodeURIComponent(artifact)}`,
      };
    }
  }
  if (Object.keys(platforms).length === 0) throw new Error('no signed updater artifacts (*.sig) found');
  return {
    version: input.version.replace(/^v/, ''),
    notes: input.notes ?? '',
    pub_date: input.pubDate,
    platforms,
  };
}

/** `v1.2.0-beta.1` → beta; `v1.2.0` → stable. Any pre-release tag (a `-` after the version) is beta. */
export function channelOfTag(tag: string): 'stable' | 'beta' {
  return /^v?\d+\.\d+\.\d+-/.test(tag) ? 'beta' : 'stable';
}

/** The public key the app verifies updates with (tauri.conf.json `plugins.updater.pubkey`). */
export function configuredPubkey(tauriConf: string): string {
  const config = JSON.parse(tauriConf) as { plugins?: { updater?: { pubkey?: unknown } } };
  const pubkey = config.plugins?.updater?.pubkey;
  return typeof pubkey === 'string' ? pubkey.trim() : '';
}

function main(argv: readonly string[]): number {
  const [command, ...rest] = argv;
  if (command === 'channel') {
    const [tag] = rest;
    if (tag === undefined) throw new Error('usage: updater-manifest.ts channel <tag>');
    process.stdout.write(`${channelOfTag(tag)}\n`);
    return 0;
  }
  if (command === 'check-pubkey') {
    if (configuredPubkey(readFileSync(path.join(REPO_ROOT, 'src-tauri/tauri.conf.json'), 'utf8')) === '') {
      process.stderr.write(
        'updater: a signing key is set but src-tauri/tauri.conf.json plugins.updater.pubkey is empty — ' +
          'commit the public key (docs/recipes/ship-desktop-updates.md)\n',
      );
      return 1;
    }
    return 0;
  }
  if (command === 'manifest') {
    const { values } = parseArgs({
      args: [...rest],
      options: {
        dir: { type: 'string' },
        version: { type: 'string' },
        'base-url': { type: 'string' },
        notes: { type: 'string' },
        'pub-date': { type: 'string' },
        out: { type: 'string' },
      },
    });
    const { dir, version } = values;
    const baseUrl = values['base-url'];
    if (dir === undefined || version === undefined || baseUrl === undefined) {
      throw new Error('usage: updater-manifest.ts manifest --dir <bundles> --version <x.y.z> --base-url <url>');
    }
    const manifest = buildManifest({
      files: readdirSync(dir),
      readSignature: (file) => readFileSync(path.join(dir, file), 'utf8'),
      version,
      baseUrl,
      ...(values.notes === undefined ? {} : { notes: values.notes }),
      pubDate: values['pub-date'] ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    });
    const json = `${JSON.stringify(manifest, null, 2)}\n`;
    if (values.out === undefined) process.stdout.write(json);
    else writeFileSync(values.out, json);
    return 0;
  }
  throw new Error('usage: updater-manifest.ts manifest|channel|check-pubkey …');
}

if (import.meta.main) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`updater-manifest: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

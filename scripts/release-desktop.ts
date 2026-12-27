/**
 * The desktop release's publish folder (docs/recipes/ship-desktop-updates.md): from the signed bundles the release
 * builds left (`CC_RELEASE=1 docker/run.sh build-deb | build-rpm | build-windows` → artifacts/{linux,rpm,windows}),
 * the files the update host serves, laid out under `<out>` exactly as under the feed's URL path:
 *
 *   <out>/updates/desktop/<channel>/<version>/<installers>   the signed installers
 *   <out>/updates/desktop/<channel>/latest.json             the feed the app reads (scripts/updater-manifest.ts)
 *
 * The feed's URL comes from src-tauri/tauri.conf.json (`plugins.updater.endpoints[0]`, its `{{channel}}` filled in),
 * and each installer's URL is `<the feed's folder>/<version>/<file>`. A pre-release version (`1.2.0-beta.1`) goes to
 * `beta`; a release to `stable` and to `beta` too (beta users get it when it is newer than their beta).
 *
 * Before writing anything it checks the release: the Windows installer and both Linux packages are there, nothing
 * unsigned is among them, and every signature verifies against the public key the app carries and binds this version
 * (`version:` in its trusted comment, what `requireSignedVersion` checks: a stale build binds an older one). It never
 * uploads: publishing is a deliberate step of its own (the recipe's rsync, `latest.json` last).
 *
 * Usage: node scripts/release-desktop.ts --version <x.y.z> [--notes <text>] [--pub-date <rfc3339>] [--out <dir>]
 *                                        [<artifact dir>…]
 *   Artifact dirs default to artifacts/linux, artifacts/rpm and artifacts/windows; --out to out/. The notes default
 *   to the version's CHANGELOG.md section (`pnpm release:version` wrote it).
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { parsePublicKey, verifySignature } from './lib/minisign.ts';
import { REPO_ROOT } from './lib/paths.ts';
import { CHANGELOG, sectionOf } from './release.ts';
import { buildManifest, channelOfTag, configuredPubkey, type UpdaterManifest } from './updater-manifest.ts';

/** What one release must carry: the platforms it updates (tauri-plugin-updater's `<os>-<arch>-<installer>`). */
export const REQUIRED_TARGETS = ['windows-x86_64-nsis', 'linux-x86_64-deb', 'linux-x86_64-rpm'] as const;
/** The installers it collects, by file name (MSI and AppImage too, when a release adds them). */
const INSTALLER = /(-setup\.exe|\.msi|\.deb|\.rpm|\.AppImage)$/;
const CHANNEL_PLACEHOLDER = '{{channel}}';

export interface ReleaseInput {
  readonly version: string;
  readonly artifactDirs: readonly string[];
  readonly outDir: string;
  /** tauri.conf.json `plugins.updater.endpoints[0]`: `https://…/{{channel}}/latest.json`. */
  readonly feed: string;
  /** tauri.conf.json `plugins.updater.pubkey`. */
  readonly pubkey: string;
  readonly notes: string;
  readonly pubDate: string;
}

export interface ChannelRelease {
  readonly channel: 'stable' | 'beta';
  /** Where latest.json is served, and the folder of this version's installers. */
  readonly feedUrl: string;
  readonly baseUrl: string;
  readonly manifest: UpdaterManifest;
}

/** The feed of a channel: the endpoint with its channel filled in. It must name a `latest.json`. */
export function feedUrl(feed: string, channel: string): URL {
  if (!feed.includes(CHANNEL_PLACEHOLDER) || !feed.endsWith('/latest.json')) {
    throw new Error(`the feed ${feed} must be <host>/…/${CHANNEL_PLACEHOLDER}/…/latest.json`);
  }
  return new URL(feed.replace(CHANNEL_PLACEHOLDER, channel));
}

/** The channels a version is published to: a pre-release to beta only, a release to stable and beta. */
export function channelsOf(version: string): readonly ('stable' | 'beta')[] {
  return channelOfTag(version) === 'beta' ? ['beta'] : ['stable', 'beta'];
}

/** The signed installers of the artifact dirs (name → path), after every check above; throws listing what is wrong. */
export function collectInstallers(
  input: Pick<ReleaseInput, 'version' | 'artifactDirs' | 'pubkey'>,
): Map<string, string> {
  const publicKey = parsePublicKey(input.pubkey);
  const found = new Map<string, string>();
  const problems: string[] = [];
  for (const dir of input.artifactDirs) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      if (!INSTALLER.test(name) || !statSync(file).isFile()) continue;
      if (found.has(name)) problems.push(`${name}: in two artifact dirs`);
      found.set(name, file);
    }
  }
  if (found.size === 0) problems.push(`no installers in ${input.artifactDirs.join(', ')}`);
  for (const [name, file] of found) {
    if (!existsSync(`${file}.sig`)) {
      problems.push(`${name}: unsigned (build it with CC_RELEASE=1 and the release key)`);
      continue;
    }
    try {
      const { trusted } = verifySignature(publicKey, readFileSync(`${file}.sig`, 'utf8'), readFileSync(file));
      if (trusted['version'] !== input.version) {
        problems.push(`${name}: its signature binds version ${trusted['version'] ?? '(none)'}, not ${input.version}`);
      }
    } catch (error) {
      problems.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (problems.length > 0) throw new Error(`the release is not ready:\n  ${problems.join('\n  ')}`);
  return found;
}

/** Checks the release, then writes each channel's folder and latest.json under `outDir`; returns what it wrote. */
export function layOutRelease(input: ReleaseInput): ChannelRelease[] {
  const installers = collectInstallers(input);
  const files = [...installers.keys()].flatMap((name) => [name, `${name}.sig`]);
  // buildManifest asks for `<installer>.sig` by name; each lives next to its installer.
  const readSignature = (sig: string): string =>
    readFileSync(`${installers.get(sig.slice(0, -'.sig'.length)) ?? sig}.sig`, 'utf8');
  const releases = channelsOf(input.version).map((channel): ChannelRelease => {
    const feed = feedUrl(input.feed, channel);
    const base = new URL(`${input.version}/`, feed);
    const manifest = buildManifest({
      files,
      readSignature,
      version: input.version,
      baseUrl: base.href,
      notes: input.notes,
      pubDate: input.pubDate,
    });
    return { channel, feedUrl: feed.href, baseUrl: base.href, manifest };
  });
  const missing = REQUIRED_TARGETS.filter((target) => !(target in (releases[0]?.manifest.platforms ?? {})));
  if (missing.length > 0) throw new Error(`the release is not ready: no installer for ${missing.join(', ')}`);

  for (const release of releases) {
    const feedFile = path.join(input.outDir, decodeURIComponent(new URL(release.feedUrl).pathname));
    const versionDir = path.join(input.outDir, decodeURIComponent(new URL(release.baseUrl).pathname));
    rmSync(versionDir, { recursive: true, force: true });
    mkdirSync(versionDir, { recursive: true });
    for (const [name, file] of installers) copyFileSync(file, path.join(versionDir, name));
    writeFileSync(feedFile, `${JSON.stringify(release.manifest, null, 2)}\n`);
  }
  return releases;
}

function main(argv: readonly string[]): void {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      version: { type: 'string' },
      notes: { type: 'string' },
      'pub-date': { type: 'string' },
      out: { type: 'string' },
    },
  });
  const version = values.version?.replace(/^v/, '');
  if (version === undefined) throw new Error('usage: release-desktop.ts --version <x.y.z> [<artifact dir>…]');
  const conf = readFileSync(path.join(REPO_ROOT, 'src-tauri/tauri.conf.json'), 'utf8');
  const endpoints = (JSON.parse(conf) as { plugins?: { updater?: { endpoints?: unknown } } }).plugins?.updater
    ?.endpoints;
  const feed = Array.isArray(endpoints) && typeof endpoints[0] === 'string' ? endpoints[0] : '';
  const pubkey = configuredPubkey(conf);
  if (pubkey === '') throw new Error('src-tauri/tauri.conf.json has no plugins.updater.pubkey');
  const changelog = path.join(REPO_ROOT, CHANGELOG);
  const notes =
    values.notes ?? (existsSync(changelog) ? (sectionOf(readFileSync(changelog, 'utf8'), version) ?? '') : '');
  const artifactDirs = positionals.length > 0 ? positionals : ['linux', 'rpm', 'windows'].map((d) => `artifacts/${d}`);
  const releases = layOutRelease({
    version,
    artifactDirs: artifactDirs.map((dir) => path.resolve(REPO_ROOT, dir)),
    outDir: path.resolve(REPO_ROOT, values.out ?? 'out'),
    feed,
    pubkey,
    notes,
    pubDate: values['pub-date'] ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  });
  for (const release of releases) {
    const targets = Object.keys(release.manifest.platforms).join(', ');
    process.stdout.write(`${release.channel}: ${release.feedUrl}\n  installers at ${release.baseUrl} (${targets})\n`);
  }
}

if (import.meta.main) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`release-desktop: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

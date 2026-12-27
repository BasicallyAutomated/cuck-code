/**
 * The downloads behind `curl … | sh` and `irm … | iex` (docs/architecture/portable-download.md): one archive per
 * system with everything in it, the pinned Node runtime, the engine, the page and the command, and the two install
 * scripts. The files differ between systems only by the runtime and the launcher, so any one machine makes them all.
 *
 *   <out>/dl/<version>/<slug>-<version>-<macos|linux|windows>-<x64|arm64>.<tar.gz|zip>
 *   <out>/dl/<version>/SHA256SUMS
 *   <out>/dl/latest.txt             the version the install scripts take
 *   <out>/install.sh, install.ps1   packaging/portable/, with the brand's names filled in
 *
 * Each carries the published source (`--source`, scripts/public-source.ts's bundle) for the project a person makes from
 * it (server/features/code/app-source.ts). Pack from a checkout of that source, never from the private tree.
 *
 * It packs what the builds left and refuses when one is missing (`--build` runs them first):
 *   dist/tauri/                      pnpm exec vite build --mode tauri
 *   packages/cli/dist/               node packages/cli/build.ts
 *   src-tauri/target/engine/tree/    node scripts/native/engine-bundle.ts --target <any> --tree-only
 *
 * It never uploads: publishing is a step of its own (docs/recipes/publish-downloads.md).
 *
 * Usage: node scripts/release-portable.ts [--out <dir>] [--only <system>,…] [--build] [--cache <dir>] --source <bundle>
 */
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import type { BrandConfig } from '../brand/types.ts';
import { brandNames } from './lib/brand-names.ts';
import { loadBrand } from './lib/load-brand.ts';
import { REPO_ROOT } from './lib/paths.ts';
import { extractNode, fetchArchive, sha256, type NodePlatform } from './native/engine/node-dist.ts';
import { zipOf, type ZipInput } from './native/engine/zip.ts';

/** Where the engine looks for it: server/features/code/app-source.ts `SOURCE_BUNDLE`. */
const SOURCE_BUNDLE = 'source.bundle';

/** The name a download carries → the Node build inside it. */
export const SYSTEMS = {
  'macos-arm64': 'darwin-arm64',
  'macos-x64': 'darwin-x64',
  'linux-x64': 'linux-x64',
  'linux-arm64': 'linux-arm64',
  'windows-x64': 'win-x64',
  'windows-arm64': 'win-arm64',
} as const satisfies Record<string, NodePlatform>;
export type System = keyof typeof SYSTEMS;

const PORTABLE = path.join(REPO_ROOT, 'packaging', 'portable');
const PARTS = {
  engine: path.join(REPO_ROOT, 'src-tauri', 'target', 'engine', 'tree'),
  web: path.join(REPO_ROOT, 'dist', 'tauri'),
  cli: path.join(REPO_ROOT, 'packages', 'cli', 'dist'),
} as const;

const isWindows = (system: System): boolean => system.startsWith('windows');
export const archiveOf = (slug: string, version: string, system: System): string =>
  `${slug}-${version}-${system}.${isWindows(system) ? 'zip' : 'tar.gz'}`;

/** An install script with the brand's names in it; a name it does not know is an error, never shipped as `@NAME@`. */
export function fillScript(text: string, brand: BrandConfig): string {
  const names = brandNames(brand);
  const values: Readonly<Record<string, string>> = {
    APP_NAME: names.appName,
    COMMAND: names.cliCommand,
    PREFIX: prefixOf(names.cliCommand),
    SITE: brand.app.homepage.replace(/\/+$/, ''),
    SLUG: names.slug,
  };
  return text.replaceAll(/@([A-Z_]+)@/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`install script: no value for @${name}@`);
    return value;
  });
}

/** The command's environment prefix (packages/cli/src/brand.ts `ENV_PREFIX`). */
const prefixOf = (command: string): string => command.toUpperCase().replaceAll('-', '_');

function filesOf(root: string, dir = ''): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) => {
      const file = path.posix.join(dir, entry.name);
      return entry.isDirectory() ? filesOf(root, file) : [file];
    });
}

function build(): void {
  const run = (command: string, args: readonly string[]) =>
    execFileSync(command, args, { cwd: REPO_ROOT, stdio: 'inherit' });
  run('pnpm', ['exec', 'vite', 'build', '--mode', 'tauri']);
  run('node', ['packages/cli/build.ts']);
  run('node', ['scripts/native/engine-bundle.ts', '--target', 'x86_64-unknown-linux-gnu', '--tree-only']);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      out: { type: 'string', default: path.join(REPO_ROOT, 'out', 'site') },
      only: { type: 'string' },
      build: { type: 'boolean', default: false },
      source: { type: 'string' },
      cache: { type: 'string', default: path.join(homedir(), '.cache', 'app-builders', 'node-dist') },
    },
  });
  const systems = (values.only?.split(',') ?? Object.keys(SYSTEMS)) as System[];
  const unknown = systems.filter((system) => !(system in SYSTEMS));
  if (unknown.length > 0) throw new Error(`no such system: ${unknown.join(', ')} (${Object.keys(SYSTEMS).join(', ')})`);
  if (values.source === undefined || !existsSync(values.source))
    throw new Error('--source: give the published source (node scripts/public-source.ts makes source.bundle)');
  if (values.build) build();
  for (const [name, needed] of [
    ['engine', 'server/main.ts'],
    ['web', 'index.html'],
    ['cli', 'cli.js'],
  ] as const) {
    if (!existsSync(path.join(PARTS[name], needed)))
      throw new Error(`${path.relative(REPO_ROOT, PARTS[name])} is not built (run this with --build)`);
  }

  const { brand } = await loadBrand();
  const names = brandNames(brand);
  const { version } = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string };
  const out = path.resolve(values.out);
  const folder = path.join(out, 'dl', version);
  const work = path.join(out, '.work');
  rmSync(work, { recursive: true, force: true });
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });

  // What every download has, laid out once; each system adds its runtime and its launcher.
  const common = path.join(work, 'common');
  mkdirSync(common, { recursive: true });
  cpSync(PARTS.engine, path.join(common, 'engine'), { recursive: true });
  copyFileSync(values.source, path.join(common, 'engine', SOURCE_BUNDLE));
  cpSync(PARTS.web, path.join(common, 'web'), { recursive: true });
  cpSync(PARTS.cli, path.join(common, 'cli'), { recursive: true });
  for (const file of ['LICENSE', 'NOTICE']) copyFileSync(path.join(REPO_ROOT, file), path.join(common, file));
  copyFileSync(path.join(PORTABLE, 'launch.mjs'), path.join(common, 'launch.mjs'));
  writeFileSync(
    path.join(common, 'install.json'),
    `${JSON.stringify({ version, prefix: prefixOf(names.cliCommand) })}\n`,
  );

  const sums: string[] = [];
  for (const system of systems) {
    const top = `${names.slug}-${version}-${system}`;
    const root = path.join(work, top);
    renameSync(common, root);
    const windows = isWindows(system);
    const { binary, license } = extractNode(SYSTEMS[system], await fetchArchive(SYSTEMS[system], values.cache));
    const node = path.join('runtime', windows ? 'node.exe' : 'node');
    const command = path.join('bin', windows ? `${names.cliCommand}.cmd` : names.cliCommand);
    mkdirSync(path.join(root, 'runtime'));
    mkdirSync(path.join(root, 'bin'));
    writeFileSync(path.join(root, node), binary);
    writeFileSync(path.join(root, 'runtime', 'LICENSE'), license);
    // cmd.exe wants CRLF, and git keeps the file with LF.
    const launcher = readFileSync(path.join(PORTABLE, windows ? 'command.cmd' : 'command.sh'), 'utf8');
    writeFileSync(path.join(root, command), windows ? launcher.replaceAll(/\r?\n/g, '\r\n') : launcher);
    chmodSync(path.join(root, node), 0o755);
    chmodSync(path.join(root, command), 0o755);

    const archive = path.join(folder, archiveOf(names.slug, version, system));
    if (windows) {
      const entries: ZipInput[] = filesOf(work, top).map((name) => ({
        name,
        data: readFileSync(path.join(work, name)),
      }));
      writeFileSync(archive, zipOf(entries));
    } else {
      // Nobody's user name or clock in it: the same commit packs to the same list of files.
      const tar = [
        '--owner=0',
        '--group=0',
        '--numeric-owner',
        '--sort=name',
        '--mtime=@0',
        '-C',
        work,
        '-czf',
        archive,
      ];
      execFileSync('tar', [...tar, top], { stdio: 'inherit' });
    }
    sums.push(`${sha256(readFileSync(archive))}  ${path.basename(archive)}`);
    process.stdout.write(`${path.relative(process.cwd(), archive)}\n`);
    for (const part of ['runtime', 'bin']) rmSync(path.join(root, part), { recursive: true });
    renameSync(root, common);
  }
  rmSync(work, { recursive: true });
  writeFileSync(path.join(folder, 'SHA256SUMS'), `${sums.join('\n')}\n`);
  writeFileSync(path.join(out, 'dl', 'latest.txt'), `${version}\n`);
  for (const script of ['install.sh', 'install.ps1'])
    writeFileSync(path.join(out, script), fillScript(readFileSync(path.join(PORTABLE, script), 'utf8'), brand));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();

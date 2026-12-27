/**
 * engine-bundle — stages what a desktop release carries for local mode's engine (docs/architecture/local-mode.md ›
 * The release bundle) and prints the Tauri config that bundles it:
 *
 *   node scripts/native/engine-bundle.ts --target <rust triple> [--cache <dir>]
 *     → src-tauri/target/engine/tree/            the server tree + production node_modules + boot.ts  (resource `engine/`)
 *       src-tauri/target/engine/bin/<binary>-node-<triple>[.exe]   the pinned Node runtime          (externalBin)
 *       src-tauri/target/engine/tauri.engine.conf.json             passed to `tauri build --config`
 *     and bundles the app's own web build (dist/tauri, which `beforeBuildCommand` writes) as the resource `web/`: the
 *     page the LAN gateway serves to a phone (engine.rs passes it as LAN_WEB_ROOT; L.17)
 *
 * The app runs `<binary>-node` (next to its own executable) on `<resources>/engine/boot.ts`: src-tauri/src/engine.rs.
 * The builders call this when the build has local mode on (docker/lib/builder.sh `engine_config`, the macOS harness);
 * a build with local mode off carries no engine. The node_modules is platform-neutral (the server's production
 * dependencies are pure JavaScript; tests/node/engine-bundle.test.ts refuses a native addon), so only the runtime
 * differs per target.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { brandNames } from '../lib/brand-names.ts';
import { loadBrand } from '../lib/load-brand.ts';
import { writeNodeFor } from './engine/node-dist.ts';
import {
  copyFiles,
  installDependencies,
  loadBundleList,
  trackedFiles,
  workspaceMap,
  writeJson,
} from './engine/tree.ts';

const REPO = join(import.meta.dirname, '..', '..');
const OUT = join(REPO, 'src-tauri', 'target', 'engine');
/** The engine's own files (copied to the tree's root). */
const BOOT_FILES = ['packaging/engine/boot.ts', 'packaging/engine/resolve.ts'];
/** The web build the LAN page serves (the app's own: a Tauri build opened in a browser runs on the web adapter). */
const WEB_BUILD = join(REPO, 'dist', 'tauri');
/** What boot.ts imports last: the server image's own entry. */
const SERVER_ENTRY = 'server/main.ts';
/** Tauri's universal macOS target and the per-architecture builds it is made of. */
export const UNIVERSAL_MACOS = 'universal-apple-darwin';
export const UNIVERSAL_MACOS_PARTS = ['aarch64-apple-darwin', 'x86_64-apple-darwin'] as const;

/** Paths inside the bundle config are relative to src-tauri/, like every other bundle path. */
function fromTauriDir(path: string): string {
  return relative(join(REPO, 'src-tauri'), path).split('\\').join('/');
}

/** Any compiled addon in the tree would tie it to one platform: refused (the tree is shared by every target). */
export function nativeAddons(folder: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (entry.endsWith('.node')) found.push(relative(folder, path));
    }
  };
  if (existsSync(folder)) walk(folder);
  return found;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      target: { type: 'string' },
      cache: { type: 'string' },
      'tree-only': { type: 'boolean', default: false },
    },
    strict: true,
  });
  const triple = values.target;
  if (!triple) throw new Error('usage: engine-bundle.ts --target <rust triple> [--cache <dir>]');
  const cache =
    values.cache ?? join(process.env['APP_BUILDERS_CACHE'] ?? join(homedir(), '.cache', 'app-builders'), 'node-dist');
  const { brand } = await loadBrand();
  const binary = brandNames(brand).artifacts.binary;

  const plan = loadBundleList(REPO);
  const tree = join(OUT, 'tree');
  rmSync(tree, { recursive: true, force: true });
  mkdirSync(tree, { recursive: true });
  const files = trackedFiles(REPO, plan.sources);
  copyFiles(REPO, files, tree);
  // The server's entry must be there: a file list that came back empty (a checkout git cannot read) would otherwise
  // ship an engine that dies at its first import.
  if (!existsSync(join(tree, SERVER_ENTRY))) {
    throw new Error(
      `the engine tree has no ${SERVER_ENTRY} (${String(files.length)} files listed from ${plan.sources.join(' ')})`,
    );
  }
  process.stderr.write(`engine-bundle: ${String(files.length)} source files in the tree\n`);
  for (const file of BOOT_FILES) writeFileSync(join(tree, basename(file)), readFileSync(join(REPO, file)));
  writeJson(join(tree, 'workspace-packages.json'), workspaceMap(REPO, plan.workspacePackages));
  const packages = installDependencies(REPO, plan.manifests, join(OUT, 'deps-stage'), tree);
  process.stderr.write(`engine-bundle: the server's dependency closure is ${String(packages)} packages\n`);
  const addons = nativeAddons(join(tree, 'node_modules'));
  if (addons.length > 0)
    throw new Error(`the engine tree holds native addons (one tree serves every target): ${addons.join(', ')}`);

  const bin = join(OUT, 'bin');
  rmSync(bin, { recursive: true, force: true });
  mkdirSync(bin, { recursive: true });
  const externalBin = join(bin, `${binary}-node`);
  if (!values['tree-only']) {
    const suffix = triple.includes('windows') ? '.exe' : '';
    const runtime = `${externalBin}-${triple}${suffix}`;
    const license = await writeNodeFor(triple, runtime, cache);
    writeFileSync(join(tree, 'NODE-LICENSE'), license);
    // A universal macOS build compiles each architecture on its own, and tauri-build looks for the externalBin under
    // that architecture's triple too: the fat runtime serves all three names (only the universal one is bundled).
    if (triple === UNIVERSAL_MACOS) {
      for (const arch of UNIVERSAL_MACOS_PARTS) copyFileSync(runtime, `${externalBin}-${arch}`);
    }
  }
  const config = join(OUT, 'tauri.engine.conf.json');
  writeJson(config, {
    bundle: {
      externalBin: [fromTauriDir(externalBin)],
      resources: { [`${fromTauriDir(tree)}/`]: 'engine/', [`${fromTauriDir(WEB_BUILD)}/`]: 'web/' },
    },
  });
  process.stdout.write(`${config}\n`);
}

if (import.meta.main) await main();

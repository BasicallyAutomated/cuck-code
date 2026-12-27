/**
 * brand-sync — writes every brand-derived file from brand/brand.config.ts (or BRAND_FILE / --brand).
 *
 *   node scripts/brand-sync.ts            regenerate (the `tauri` package script runs this first)
 *   node scripts/brand-sync.ts --check    regenerate in memory, list every drifted file, exit 1 on drift
 *
 * Options: --brand <file>   brand module to use (default: BRAND_FILE, else brand/brand.config.ts)
 *          --out <dir>      write/check under <dir> instead of the repo root (tests, previews)
 *          --skip-icons     leave raster icons alone (text outputs only)
 *
 * Outputs (see scripts/lib/brand-outputs.ts): brand-owned keys of src-tauri/tauri.conf.json and the per-OS
 * tauri.{linux,windows,macos}.conf.json, src-tauri/brand.gen.json, packaging/linux/* and packaging/flatpak/*,
 * the install block of docs/native-builds.md, raster icons (src-tauri/icons/, public/brand/), and the
 * ownership manifest scripts/.brand-sync.manifest.json.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { contrastReport } from '../brand/brand.schema.ts';
import type { BrandConfig } from '../brand/types.ts';
import { brandOutputs } from './lib/brand-outputs.ts';
import { brandIconSvg, generateIcons, iconState, TAURI_ICON_DIR, WEB_ICON_DIR, type TauriRunner } from './lib/icons.ts';
import { loadBrand } from './lib/load-brand.ts';
import { readManifest } from './lib/manifest.ts';
import { readPackageInfo, REPO_ROOT, toPosix } from './lib/paths.ts';
import { planSync, type FileChange } from './lib/sync-plan.ts';

export interface SyncOptions {
  readonly brand: BrandConfig;
  readonly brandFile: string;
  /** Directory the outputs live under (the repo root unless --out). */
  readonly root: string;
  readonly check: boolean;
  readonly skipIcons: boolean;
  /** YYYY-MM-DD recorded for a version synced for the first time. */
  readonly today: string;
  readonly runTauri?: TauriRunner;
}

export interface SyncResult {
  /** Files that differ from the brand (check) or were written/deleted (sync). */
  readonly changed: readonly FileChange[];
  readonly icons: 'skipped' | 'up-to-date' | 'stale' | 'regenerated';
  readonly iconDetail?: string;
}

/** Release dates must be reproducible: SOURCE_DATE_EPOCH (reproducible-builds convention) wins over the clock. */
export function todayUtc(env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): string {
  const epoch = env['SOURCE_DATE_EPOCH'];
  const date = epoch !== undefined && /^\d+$/.test(epoch) ? new Date(Number(epoch) * 1000) : now;
  return date.toISOString().slice(0, 10);
}

export async function syncBrand(options: SyncOptions): Promise<SyncResult> {
  const { brand, root } = options;
  const pkg = readPackageInfo();
  const previous = readManifest(root);
  const releases = { ...previous.releases, [pkg.version]: previous.releases[pkg.version] ?? options.today };
  const outputs = brandOutputs({ brand, version: pkg.version, releases, license: pkg.license });
  const plan = await planSync(root, outputs, previous, { dirs: [TAURI_ICON_DIR, WEB_ICON_DIR], releases });
  const changed = plan.changes.filter((change) => change.status !== 'unchanged');

  if (!options.check) {
    for (const change of changed) {
      const target = path.join(root, change.path);
      if (change.status === 'delete') {
        rmSync(target, { force: true });
      } else if (change.content !== undefined) {
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, change.content);
      }
    }
  }

  if (options.skipIcons) return { changed, icons: 'skipped' };
  const svg = brandIconSvg(brand, options.brandFile);
  const state = iconState(root, svg);
  if (state.upToDate) return { changed, icons: 'up-to-date' };
  const iconDetail = state.issues.join('; ');
  if (options.check) return { changed, icons: 'stale', iconDetail };
  generateIcons(root, svg, options.runTauri);
  return { changed, icons: 'regenerated', iconDetail };
}

function printContrastTable(brand: BrandConfig): void {
  const rows = contrastReport(brand);
  const failures = rows.filter((row) => !row.pass);
  const weakest = [...rows].sort((a, b) => a.ratio / a.min - b.ratio / b.min).slice(0, 8);
  console.log(
    `brand:check contrast — ${String(rows.length)} pairs, ${String(failures.length)} below minimum. Tightest:`,
  );
  for (const row of failures.length > 0 ? failures : weakest) {
    const mark = row.pass ? 'ok  ' : 'FAIL';
    console.log(
      `  ${mark} ${row.scheme.padEnd(5)} ${`${row.fg} on ${row.bg}`.padEnd(42)} ${row.ratio.toFixed(2).padStart(5)}:1 (min ${String(row.min)}, ${row.rule})`,
    );
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      check: { type: 'boolean', default: false },
      brand: { type: 'string' },
      out: { type: 'string' },
      'skip-icons': { type: 'boolean', default: false },
    },
    strict: true,
  });
  const loaded = await loadBrand(values.brand);
  const root = path.resolve(values.out ?? REPO_ROOT);
  const check = values.check;
  if (check) printContrastTable(loaded.brand);

  const result = await syncBrand({
    brand: loaded.brand,
    brandFile: loaded.file,
    root,
    check,
    skipIcons: values['skip-icons'],
    today: todayUtc(),
  });

  const where = root === REPO_ROOT ? '' : ` (under ${root})`;
  if (check) {
    const drift = [...result.changed.map((c) => `${c.path}: ${c.detail ?? c.status}`)];
    if (result.icons === 'stale') drift.push(`${TAURI_ICON_DIR}/, ${WEB_ICON_DIR}/: ${result.iconDetail ?? 'stale'}`);
    if (drift.length > 0) {
      console.error(`brand:check: ${String(drift.length)} generated file(s) out of sync with the brand${where}:`);
      for (const line of drift) console.error(`  - ${line}`);
      console.error('Run `pnpm brand:sync` and commit the result.');
      process.exit(1);
    }
    console.log(`brand:check: generated files match the brand${where}.`);
    return;
  }

  for (const change of result.changed) console.log(`  ${change.status.padEnd(6)} ${toPosix(change.path)}`);
  if (result.icons === 'regenerated')
    console.log(`  icons  ${TAURI_ICON_DIR}/, ${WEB_ICON_DIR}/ (${result.iconDetail ?? 'regenerated'})`);
  const count = result.changed.length + (result.icons === 'regenerated' ? 1 : 0);
  console.log(count === 0 ? `brand-sync: up to date${where}.` : `brand-sync: ${String(count)} change(s)${where}.`);
}

if (import.meta.main) await main();

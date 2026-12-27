/**
 * Saved design variants (`brand/variants/<name>.ts`, scripts/lib/brand-variants.ts):
 *
 *   pnpm brand:variants               list the variants with their contrast summary (* = the one being previewed)
 *   pnpm brand:use <name>             preview a variant in the dev server (writes brand/.active-variant)
 *   pnpm brand:use --reset            back to the main brand
 *   pnpm brand:promote <name>         write the variant's values into brand/brand.config.ts, then brand:sync
 *   pnpm brand:promote <name> --dry-run   print what would change, write nothing
 *   node scripts/brand-variants.ts check  validate every variant (part of `pnpm brand:check`)
 *
 * Options: --root <dir>  repository root (default: this repo; tests use a temporary copy)
 *          --no-sync     promote without running brand:sync afterwards
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import * as prettier from 'prettier';
import { contrastReport, validateBrand, type ContrastRow } from '../brand/brand.schema.ts';
import type { BrandConfig } from '../brand/types.ts';
import { iconSvg, logoSvg } from '../tools/vite-plugin-brand/assets.ts';
import { deepEqual } from '../tools/vite-plugin-brand/config-source.ts';
import { checkFonts } from '../tools/vite-plugin-brand/fonts.ts';
import { brandAssetsDir, importBrand } from '../tools/vite-plugin-brand/load-brand.ts';
import { describeChanges, planPromotion, PromoteError } from './lib/brand-promote.ts';
import { readActiveVariant, VARIANT_NAME_RE, variantFile, variantNames, variantPaths } from './lib/brand-variants.ts';
import { REPO_ROOT } from './lib/paths.ts';

export const USAGE = [
  'Usage: pnpm brand:variants | pnpm brand:use <name> | pnpm brand:use --reset | pnpm brand:promote <name> [--dry-run]',
  '       node scripts/brand-variants.ts check',
].join('\n');

export class VariantError extends Error {
  override readonly name = 'VariantError';
}

export interface ContrastSummary {
  readonly pairs: number;
  readonly failing: number;
  /** The pair closest to (or furthest below) its minimum. */
  readonly tightest: ContrastRow | undefined;
}

export function contrastSummary(brand: BrandConfig): ContrastSummary {
  const rows = contrastReport(brand);
  const tightest = rows.reduce<ContrastRow | undefined>(
    (least, row) => (least === undefined || row.ratio / row.min < least.ratio / least.min ? row : least),
    undefined,
  );
  return { pairs: rows.length, failing: rows.filter((row) => !row.pass).length, tightest };
}

export function formatSummary(summary: ContrastSummary): string {
  const { tightest } = summary;
  const tight =
    tightest === undefined
      ? ''
      : `; tightest ${tightest.scheme} ${tightest.fg} on ${tightest.bg} ${tightest.ratio.toFixed(2)}:1 (min ${String(tightest.min)})`;
  return `${String(summary.pairs)} pairs, ${String(summary.failing)} below minimum${tight}`;
}

export interface VariantReport {
  readonly name: string;
  readonly file: string;
  readonly brand: BrandConfig | undefined;
  /** Load, schema, contrast, font and art problems: any of them keeps the dev server from starting. */
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

/** Everything the brand plugin checks before it serves a brand, run against one variant. */
export async function checkVariant(root: string, name: string): Promise<VariantReport> {
  const file = variantFile(root, name);
  let brand: BrandConfig;
  try {
    brand = await importBrand(file);
  } catch (error) {
    return {
      name,
      file,
      brand: undefined,
      errors: [error instanceof Error ? error.message : String(error)],
      warnings: [],
    };
  }
  const validation = validateBrand(brand);
  const errors = [...validation.errors];
  if (errors.length === 0) {
    const assets = brandAssetsDir(file);
    errors.push(...checkFonts(brand, REPO_ROOT, path.join(assets, 'fonts')));
    try {
      const read = (relative: string): string => readFileSync(path.join(assets, relative), 'utf8');
      iconSvg(brand, read);
      logoSvg(brand, read, 'light');
      logoSvg(brand, read, 'dark');
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  return { name, file, brand, errors, warnings: validation.warnings };
}

function requireVariant(root: string, name: string | undefined): string {
  if (name === undefined) throw new VariantError(`name a variant.\n${USAGE}`);
  if (!VARIANT_NAME_RE.test(name)) throw new VariantError(`"${name}" is not a variant name (kebab-case: a-z, 0-9, -)`);
  const known = variantNames(root);
  if (!known.includes(name)) {
    throw new VariantError(
      `no variant "${name}" in brand/variants/ (have: ${known.join(', ') || 'none'}). Save one from /__gallery?tune (Download as variant).`,
    );
  }
  return name;
}

/** `pnpm brand:variants`: one line per variant, the main brand first. */
export async function listVariants(root: string): Promise<string[]> {
  const active = readActiveVariant(root);
  const lines: string[] = [];
  const main = await importBrand(variantPaths(root).main);
  lines.push(`${active === undefined ? '*' : ' '} (main)  ${formatSummary(contrastSummary(main))}`);
  const names = variantNames(root);
  const width = Math.max(6, ...names.map((name) => name.length));
  for (const name of names) {
    const report = await checkVariant(root, name);
    const mark = name === active ? '*' : ' ';
    const status =
      report.brand === undefined
        ? `cannot load: ${report.errors[0] ?? ''}`
        : `${formatSummary(contrastSummary(report.brand))}${report.errors.length > 0 ? ` — INVALID (${String(report.errors.length)} problem(s); run brand:check)` : ''}`;
    lines.push(`${mark} ${name.padEnd(width)}  ${status}`);
  }
  if (names.length === 0) lines.push('  (no variants yet: save one from /__gallery?tune, Download as variant)');
  return lines;
}

/** `pnpm brand:use <name>` / `--reset`: returns what to print. */
export async function useVariant(root: string, name: string | undefined, reset: boolean): Promise<string[]> {
  const { active } = variantPaths(root);
  if (reset) {
    const previous = readActiveVariant(root);
    rmSync(active, { force: true });
    return [
      previous === undefined
        ? 'brand:use: already on the main brand.'
        : `brand:use: back to the main brand (was "${previous}").`,
      'A running dev server restarts itself; otherwise run `pnpm dev`.',
    ];
  }
  const chosen = requireVariant(root, name);
  const report = await checkVariant(root, chosen);
  if (report.errors.length > 0) {
    throw new VariantError(
      `variant "${chosen}" is invalid, so the dev server would refuse it:\n${report.errors.map((error) => `  - ${error}`).join('\n')}`,
    );
  }
  writeFileSync(active, `${chosen}\n`);
  const lines = [
    `brand:use: the dev server now previews "${chosen}" (brand/variants/${chosen}.ts).`,
    'A running `pnpm dev` (or the LAN preview unit) restarts itself within a second; reload the page. Otherwise run `pnpm dev`.',
    'Builds, tests and brand:check still use brand/brand.config.ts. Back to it: `pnpm brand:use --reset`.',
  ];
  if (process.env['BRAND_FILE'])
    lines.push('Note: BRAND_FILE is set in this shell, and it wins over the active variant.');
  return lines;
}

/** `node scripts/brand-variants.ts check`: every variant must be a brand the dev server would accept. */
export async function checkAll(root: string): Promise<{ readonly ok: boolean; readonly lines: string[] }> {
  const names = variantNames(root);
  const lines: string[] = [];
  let ok = true;
  for (const name of names) {
    const report = await checkVariant(root, name);
    for (const warning of report.warnings) lines.push(`brand variant warning (${name}): ${warning}`);
    if (report.errors.length > 0) {
      ok = false;
      lines.push(`brand variant "${name}" (brand/variants/${name}.ts) is invalid:`);
      for (const error of report.errors) lines.push(`  - ${error}`);
    } else if (report.brand !== undefined) {
      lines.push(`  ok   ${name}: ${formatSummary(contrastSummary(report.brand))}`);
    }
  }
  const active = readActiveVariant(root);
  if (active !== undefined && !names.includes(active)) {
    lines.push(`brand/.active-variant names "${active}", which does not exist (pnpm brand:use --reset)`);
  }
  lines.unshift(`brand:check variants — ${String(names.length)} variant(s)${ok ? ', all valid' : ''}:`);
  return { ok, lines };
}

export interface PromoteOptions {
  readonly dryRun: boolean;
  readonly sync: boolean;
}

/** `pnpm brand:promote <name>`: edits brand/brand.config.ts in place (comments and layout kept). */
export async function promoteVariant(
  root: string,
  name: string | undefined,
  options: PromoteOptions,
): Promise<string[]> {
  const chosen = requireVariant(root, name);
  const report = await checkVariant(root, chosen);
  if (report.brand === undefined || report.errors.length > 0) {
    throw new VariantError(
      `refusing to promote "${chosen}": brand:check would fail on it:\n${report.errors.map((error) => `  - ${error}`).join('\n')}`,
    );
  }
  const mainFile = variantPaths(root).main;
  const base = await importBrand(mainFile);
  const source = readFileSync(mainFile, 'utf8');
  const plan = planPromotion(source, base, report.brand, mainFile);
  const lines = [`brand:promote ${chosen}: ${String(plan.changes.length)} field(s) differ from brand/brand.config.ts`];
  lines.push(...describeChanges(plan.changes).map((line) => `  ${line}`));
  if (plan.changes.length === 0) {
    lines.push('Nothing to do: the main brand already has these values.');
    return lines;
  }
  const config = (await prettier.resolveConfig(path.join(REPO_ROOT, 'brand', 'brand.config.ts'))) ?? {};
  const text = await prettier.format(plan.text, { ...config, filepath: mainFile });

  // Prove the edit before keeping it: the edited file, imported, must equal the variant.
  const probe = path.join(path.dirname(mainFile), `.promote-${String(process.pid)}.ts`);
  writeFileSync(probe, text);
  let result: BrandConfig;
  try {
    result = ((await import(`${pathToFileURL(probe).href}?t=${String(Date.now())}`)) as { brand: BrandConfig }).brand;
  } finally {
    rmSync(probe, { force: true });
  }
  if (!deepEqual(result, report.brand)) {
    throw new VariantError(
      'the edited brand file would not equal the variant (an unusual construct in brand/brand.config.ts?); nothing was written. Copy the fields listed above by hand.',
    );
  }
  if (options.dryRun) {
    lines.push('Dry run: nothing written.');
    return lines;
  }
  writeFileSync(mainFile, text);
  lines.push('Wrote brand/brand.config.ts.');
  if (options.sync) {
    const sync = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'brand-sync.ts')], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, BRAND_FILE: '' },
    });
    if (sync.status !== 0)
      throw new VariantError('brand:sync failed after the promotion; fix it, then run `pnpm brand:sync`.');
  }
  lines.push(
    `brand/variants/${chosen}.ts now matches the main brand: keep it as a starting point or delete it.`,
    readActiveVariant(root) === chosen
      ? 'It is still the previewed variant: `pnpm brand:use --reset` to preview the main brand.'
      : '',
    'Next: `pnpm brand:check`, then `pnpm verify` (visual baselines change with the brand: see docs/rebranding.md).',
  );
  return lines.filter((line) => line !== '');
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    options: {
      reset: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      'no-sync': { type: 'boolean', default: false },
      root: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
    allowPositionals: true,
    strict: true,
  });
  const [command, name] = positionals;
  const root = path.resolve(values.root ?? REPO_ROOT);
  if (values.help || command === undefined) {
    console.log(USAGE);
    return command === undefined && !values.help ? 2 : 0;
  }
  try {
    switch (command) {
      case 'list':
        for (const line of await listVariants(root)) console.log(line);
        return 0;
      case 'use':
        if (name === undefined && !values.reset) {
          const active = readActiveVariant(root);
          console.log(
            active === undefined ? 'brand:use: previewing the main brand.' : `brand:use: previewing "${active}".`,
          );
          console.log(`Variants: ${variantNames(root).join(', ') || 'none'}. Pick one with \`pnpm brand:use <name>\`.`);
          return 0;
        }
        for (const line of await useVariant(root, name, values.reset)) console.log(line);
        return 0;
      case 'promote':
        for (const line of await promoteVariant(root, name, { dryRun: values['dry-run'], sync: !values['no-sync'] }))
          console.log(line);
        return 0;
      case 'check': {
        const { ok, lines } = await checkAll(root);
        for (const line of lines) (ok ? console.log : console.error)(line);
        return ok ? 0 : 1;
      }
      default:
        console.error(`brand variants: unknown command "${command}"\n${USAGE}`);
        return 2;
    }
  } catch (error) {
    if (error instanceof VariantError || error instanceof PromoteError) {
      console.error(`brand:${command}: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

if (import.meta.main) process.exitCode = await main();

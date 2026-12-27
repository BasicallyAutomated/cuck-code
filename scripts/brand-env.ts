/**
 * brand-env — prints the brand-derived names that CI, Dockerfiles, PowerShell, WDIO and smoke scripts need,
 * so none of them hardcodes an app name, binary or artifact path.
 *
 *   node scripts/brand-env.ts --sh       export KEY='value' lines      eval "$(node scripts/brand-env.ts --sh)"
 *   node scripts/brand-env.ts --pwsh     $env:KEY = 'value' lines      node scripts/brand-env.ts --pwsh | Invoke-Expression
 *   node scripts/brand-env.ts --github   KEY=value lines               node scripts/brand-env.ts --github >> "$GITHUB_ENV"
 *   node scripts/brand-env.ts --json     one JSON object
 *   node scripts/brand-env.ts --get KEY  the raw value of one key (no quoting)
 *
 * Also honours BRAND_FILE / --brand <file>. Artifact values are version-agnostic globs (bundler naming).
 */
import { parseArgs } from 'node:util';
import type { BrandConfig } from '../brand/types.ts';
import { brandNames } from './lib/brand-names.ts';
import { loadBrand } from './lib/load-brand.ts';
import { readPackageInfo } from './lib/paths.ts';
import { githubEnvEntry, pwshQuote, shQuoteAlways } from './lib/quote.ts';

export type BrandEnv = Readonly<Record<string, string>>;
export type EnvFormat = 'sh' | 'pwsh' | 'github' | 'json';

export function brandEnv(brand: BrandConfig, version: string): BrandEnv {
  const names = brandNames(brand);
  const a = names.artifacts;
  return {
    BRAND_APP_NAME: names.appName,
    BRAND_SLUG: names.slug,
    BRAND_IDENTIFIER: names.identifier,
    BRAND_PKG_NAME: names.pkgName,
    BRAND_DESKTOP_FILE: names.desktopFile,
    BRAND_METAINFO_FILE: names.metainfoFile,
    BRAND_FLATPAK_ID: names.flatpakId,
    BRAND_VERSION: version,
    BRAND_BINARY: a.binary,
    BRAND_BINARY_WINDOWS: a.binaryWindows,
    BRAND_MAC_APP: a.macApp,
    BRAND_DEB_GLOB: a.debGlob,
    BRAND_RPM_GLOB: a.rpmGlob,
    BRAND_NSIS_GLOB: a.nsisGlob,
    BRAND_MSI_GLOB: a.msiGlob,
    BRAND_DMG_GLOB: a.dmgGlob,
    BRAND_FLATPAK_BUNDLE: a.flatpakBundle,
  };
}

export function formatEnv(env: BrandEnv, format: EnvFormat): string {
  const entries = Object.entries(env);
  switch (format) {
    case 'sh':
      return entries.map(([key, value]) => `export ${key}=${shQuoteAlways(value)}`).join('\n') + '\n';
    case 'pwsh':
      return entries.map(([key, value]) => `$env:${key} = ${pwshQuote(value)}`).join('\n') + '\n';
    case 'github':
      return entries.map(([key, value]) => githubEnvEntry(key, value)).join('\n') + '\n';
    case 'json':
      return `${JSON.stringify(env, null, 2)}\n`;
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      sh: { type: 'boolean', default: false },
      pwsh: { type: 'boolean', default: false },
      github: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      get: { type: 'string' },
      brand: { type: 'string' },
    },
    strict: true,
  });
  const formats = (['sh', 'pwsh', 'github', 'json'] as const).filter((format) => values[format]);
  if (formats.length > 1 || (formats.length > 0 && values.get !== undefined)) {
    console.error('brand-env: pick one of --sh, --pwsh, --github, --json, --get KEY');
    process.exit(2);
  }
  const { brand } = await loadBrand(values.brand);
  const env = brandEnv(brand, readPackageInfo().version);
  if (values.get !== undefined) {
    const value = env[values.get];
    if (value === undefined) {
      console.error(`brand-env: unknown key ${values.get} (known: ${Object.keys(env).join(', ')})`);
      process.exit(2);
    }
    process.stdout.write(`${value}\n`);
    return;
  }
  process.stdout.write(formatEnv(env, formats[0] ?? 'sh'));
}

if (import.meta.main) await main();

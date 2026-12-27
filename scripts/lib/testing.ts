/**
 * Test helpers for the script suites (not a test file itself). Fixture brands are written as `.mts` modules
 * that spread the repo's brand and override identity fields, so a fixture never repeats the active brand's
 * literals and stays valid when the default brand changes.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BrandConfig } from '../../brand/types.ts';
import { DEFAULT_BRAND_FILE } from './load-brand.ts';
import { REPO_ROOT } from './paths.ts';

export function makeTempDir(prefix: string): { readonly dir: string; readonly cleanup: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), `${prefix}-`));
  return {
    dir,
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

type AppOverrides = { readonly [K in keyof BrandConfig['app']]?: BrandConfig['app'][K] };
type ColorOverrides = { readonly [K in keyof BrandConfig['color']]?: BrandConfig['color'][K] };

export interface FixtureOverrides {
  readonly app?: AppOverrides;
  readonly color?: ColorOverrides;
  readonly fileName?: string;
}

/**
 * Writes a brand module = the repo brand with `app`/`color` overrides; returns its path. Art is always generated
 * (`assets: {}`): the module lives outside brand/, with no assets/ directory beside it, and generated art follows
 * the fixture's own colors, so a recolored fixture has a different icon.
 */
export function writeFixtureBrand(dir: string, overrides: FixtureOverrides): string {
  const file = path.join(dir, overrides.fileName ?? 'fixture.brand.mts');
  const base = pathToFileURL(DEFAULT_BRAND_FILE).href;
  writeFileSync(
    file,
    `import { brand as base } from ${JSON.stringify(base)};\n` +
      `export const brand = {\n` +
      `  ...base,\n` +
      `  app: { ...base.app, ...${JSON.stringify(overrides.app ?? {})} },\n` +
      `  assets: {},\n` +
      `  color: { ...base.color, ...${JSON.stringify(overrides.color ?? {})} },\n` +
      `};\n`,
  );
  return file;
}

export interface RunResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs a script the way package.json does (`node scripts/<name>.ts`), from the repo root. */
export function runScript(script: string, args: readonly string[], env: NodeJS.ProcessEnv = {}): RunResult {
  const result = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', script), ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: { ...process.env, BRAND_FILE: '', ...env },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

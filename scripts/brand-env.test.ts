import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { brand } from '#brand';
import { afterAll, describe, expect, it } from 'vitest';
import { bundleArtifactNames, desktopFileName, linuxPackageName, slugOf } from '../brand/derive.ts';
import { brandEnv, formatEnv, type BrandEnv } from './brand-env.ts';
import { readPackageInfo } from './lib/paths.ts';
import { makeTempDir, runScript, writeFixtureBrand } from './lib/testing.ts';

const hasCommand = (command: string): boolean => spawnSync('sh', ['-c', `command -v ${command}`]).status === 0;

/** Values that break naive quoting in at least one target shell. */
const HOSTILE: BrandEnv = {
  BRAND_PLAIN: 'simple',
  BRAND_SPACES: 'two  spaces',
  BRAND_SINGLE: "it's",
  BRAND_DOUBLE: 'say "hi"',
  BRAND_DOLLAR: '$HOME $(id) `id`',
  BRAND_BACKSLASH: 'C:\\path\\',
  BRAND_TYPOGRAPHIC: 'Bob’s ‘app’',
  BRAND_GLOB: 'App_*-setup.exe',
  BRAND_EMPTY: '',
};

describe('brandEnv', () => {
  it('derives every name with the bundler-mirroring helpers', () => {
    const env = brandEnv(brand, '1.2.3');
    const artifacts = bundleArtifactNames(brand.app.name);
    expect(env).toMatchObject({
      BRAND_APP_NAME: brand.app.name,
      BRAND_SLUG: slugOf(brand.app.name),
      BRAND_IDENTIFIER: brand.app.identifier,
      BRAND_PKG_NAME: linuxPackageName(brand.app.name),
      BRAND_DESKTOP_FILE: desktopFileName(brand.app.name),
      BRAND_VERSION: '1.2.3',
      BRAND_DEB_GLOB: artifacts.debGlob,
      BRAND_RPM_GLOB: artifacts.rpmGlob,
      BRAND_NSIS_GLOB: artifacts.nsisGlob,
      BRAND_MSI_GLOB: artifacts.msiGlob,
      BRAND_DMG_GLOB: artifacts.dmgGlob,
      BRAND_MAC_APP: artifacts.macApp,
      BRAND_FLATPAK_BUNDLE: artifacts.flatpakBundle,
    });
  });
});

describe('formatEnv quoting', () => {
  const tmp = makeTempDir('brand-env');
  afterAll(() => {
    tmp.cleanup();
  });

  it('--sh round-trips every value through a POSIX shell', () => {
    const file = path.join(tmp.dir, 'env.sh');
    writeFileSync(file, formatEnv(HOSTILE, 'sh'));
    const keys = Object.keys(HOSTILE);
    const script = `. "$1"; for k in ${keys.join(' ')}; do eval "printf '%s\\0' \\"\\$$k\\""; done`;
    const result = spawnSync('sh', ['-c', script, 'sh', file], { encoding: 'utf8' });
    expect(result.stderr).toBe('');
    expect(result.stdout.split('\0').slice(0, -1)).toEqual(Object.values(HOSTILE));
  });

  it.skipIf(!hasCommand('pwsh'))('--pwsh round-trips every value through PowerShell', { timeout: 30_000 }, () => {
    const file = path.join(tmp.dir, 'env.ps1');
    writeFileSync(file, formatEnv(HOSTILE, 'pwsh'));
    const keys = Object.keys(HOSTILE);
    const script = `. '${file}'; @(${keys.map((k) => `'${k}'`).join(',')}) | ForEach-Object { [Console]::Out.Write([Environment]::GetEnvironmentVariable($_) + [char]0) }`;
    const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
    expect(result.stderr).toBe('');
    // Assigning '' removes a PowerShell env var; GetEnvironmentVariable then returns null, which also reads back empty.
    expect(result.stdout.split('\0').slice(0, -1)).toEqual(Object.values(HOSTILE));
  });

  it('--pwsh doubles ASCII and typographic single quotes', () => {
    expect(formatEnv({ K: "a'b’c" }, 'pwsh')).toBe("$env:K = 'a''b’’c'\n");
  });

  it('--github writes KEY=value and switches to a heredoc for multi-line values', () => {
    expect(formatEnv({ A: 'x y', B: "it's" }, 'github')).toBe("A=x y\nB=it's\n");
    expect(formatEnv({ M: 'line1\nline2' }, 'github')).toBe('M<<BRAND_ENV_EOF\nline1\nline2\nBRAND_ENV_EOF\n');
    expect(formatEnv({ M: 'a\nBRAND_ENV_EOF' }, 'github')).toBe(
      'M<<BRAND_ENV_EOF_\na\nBRAND_ENV_EOF\nBRAND_ENV_EOF_\n',
    );
  });

  it('--json is a plain object', () => {
    expect(JSON.parse(formatEnv(HOSTILE, 'json'))).toEqual(HOSTILE);
  });
});

describe('brand-env CLI', () => {
  const tmp = makeTempDir('brand-env-cli');
  afterAll(() => {
    tmp.cleanup();
  });

  it('honours --brand and prints JSON', () => {
    const fixture = writeFixtureBrand(tmp.dir, { app: { name: 'Orbit Desk', identifier: 'io.orbitdesk.desk' } });
    const result = runScript('brand-env.ts', ['--json', '--brand', fixture]);
    expect(result.status).toBe(0);
    const env = JSON.parse(result.stdout) as Record<string, string>;
    expect(env['BRAND_APP_NAME']).toBe('Orbit Desk');
    expect(env['BRAND_SLUG']).toBe('orbit-desk');
    expect(env['BRAND_DESKTOP_FILE']).toBe('Orbit Desk.desktop');
    expect(env['BRAND_VERSION']).toBe(readPackageInfo().version);
    // tauri-bundler names every installer file after productName; only the package metadata uses the slug.
    expect(env['BRAND_PKG_NAME']).toBe('orbit-desk');
    expect(env['BRAND_DEB_GLOB']).toBe('Orbit Desk_*_*.deb');
    expect(env['BRAND_RPM_GLOB']).toBe('Orbit Desk-*.rpm');
    expect(env['BRAND_DMG_GLOB']).toBe('Orbit Desk_*.dmg');
  });

  it('honours BRAND_FILE, and --get prints one raw value', () => {
    const fixture = writeFixtureBrand(tmp.dir, { app: { name: 'Orbit Desk' }, fileName: 'env.brand.mts' });
    const result = runScript('brand-env.ts', ['--get', 'BRAND_NSIS_GLOB'], { BRAND_FILE: fixture });
    expect(result.stdout).toBe('Orbit Desk_*-setup.exe\n');
  });

  it('rejects unknown keys and conflicting formats', () => {
    expect(runScript('brand-env.ts', ['--get', 'NOPE']).status).toBe(2);
    expect(runScript('brand-env.ts', ['--sh', '--json']).status).toBe(2);
  });

  it('defaults to --sh output', () => {
    const result = runScript('brand-env.ts', []);
    expect(result.stdout).toContain(`export BRAND_SLUG='${slugOf(brand.app.name)}'\n`);
  });
});

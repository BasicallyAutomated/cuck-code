/**
 * playwright.config.ts: which projects a run gets, and the claims their names make.
 *  - FORCED_JS_FALLBACKS only lists features some src code really feature-detects with `CSS.supports()`:
 *    the 'fallbacks' project patches only that function (stylesheet @supports is evaluated natively), so an
 *    entry nothing queries would claim coverage that does not exist.
 *  - Tier B (`@perf`) runs only in the `perf` project (PW_PERF=1), alone; every other project leaves it out,
 *    and the variant projects also leave out `@skip-variants`.
 *  - text-200-compact is a phone at 200% text; a rebrand run ignores the default brand's screenshots.
 *  - every page runs in the e2e clock's zone (UTC unless E2E_TIMEZONE says otherwise).
 * The config reads the environment when it loads, so every case loads a fresh copy under its own env.
 */
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');

type Config = typeof import('../../playwright.config.ts');

async function loadConfig(env: Readonly<Record<string, string>> = {}): Promise<Config> {
  vi.resetModules();
  for (const name of [
    'PW_PERF',
    'PW_ALL_BROWSERS',
    'PW_CHROMIUM',
    'PW_WORKERS',
    'BRAND_FILE',
    'CI',
    'E2E_LANE',
    'E2E_NOW',
    'E2E_TIMEZONE',
  ]) {
    vi.stubEnv(name, env[name]);
  }
  return import('../../playwright.config.ts');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

const names = (config: Config): (string | undefined)[] => (config.default.projects ?? []).map((p) => p.name);
const project = (config: Config, name: string) => {
  const found = config.default.projects?.find((p) => p.name === name);
  if (!found) throw new Error(`project ${name} missing`);
  return found;
};
const asList = <T>(value: T | readonly T[] | undefined): readonly T[] =>
  value === undefined ? [] : Array.isArray(value) ? (value as readonly T[]) : [value as T];
const sources = (value: RegExp | readonly RegExp[] | undefined): string[] => asList(value).map((r) => r.source);

describe('playwright.config.ts', () => {
  it('forces only JS fallbacks some source file really feature-detects', async () => {
    const { FORCED_JS_FALLBACKS } = await loadConfig();
    const queries: string[] = [];
    for (const file of globSync(['src/**/*.{ts,tsx}', 'packages/{ui,chat-ui}/src/**/*.{ts,tsx}'], { cwd: ROOT })) {
      if (/\.test\.tsx?$/.test(file)) continue;
      for (const match of readFileSync(path.join(ROOT, file), 'utf8').matchAll(/CSS\.supports\(([^)]*)\)/g)) {
        queries.push(match[1] ?? '');
      }
    }
    expect(queries.length).toBeGreaterThan(0);
    for (const feature of FORCED_JS_FALLBACKS) {
      expect(
        queries.some((query) => query.includes(feature)),
        `no CSS.supports() call in src queries '${feature}'`,
      ).toBe(true);
    }
  });

  it('host runs: the Chromium projects, none of them with Tier B', async () => {
    const config = await loadConfig();
    expect(names(config)).toEqual(['chromium', 'pixel', 'fallbacks', 'small', 'text-200', 'text-200-compact']);
    for (const p of config.default.projects ?? []) expect(sources(p.grepInvert)).toContain('@perf\\b');
    for (const name of ['fallbacks', 'small', 'text-200', 'text-200-compact']) {
      expect(sources(project(config, name).grepInvert)).toContain('@skip-variants\\b');
    }
    expect(sources(project(config, 'chromium').grepInvert)).not.toContain('@skip-variants\\b');
    expect(config.default.ignoreSnapshots).toBe(false);
  });

  it('text-200-compact is a phone at 200% text', async () => {
    const config = await loadConfig();
    const compact = project(config, 'text-200-compact');
    expect(compact.use).toMatchObject({ rootFontSize: '200%', isMobile: true });
    expect(compact.use?.viewport?.width).toBeLessThan(500);
  });

  it('PW_PERF=1: only the perf project — Chromium, @perf, one worker, no parallelism', async () => {
    const config = await loadConfig({ PW_PERF: '1' });
    expect(names(config)).toEqual(['perf']);
    const perf = project(config, 'perf');
    expect(sources(perf.grep)).toEqual(['@perf\\b']);
    expect(perf.use?.defaultBrowserType ?? 'chromium').toBe('chromium');
    expect(perf).toMatchObject({ workers: 1, fullyParallel: false });
    expect(config.default).toMatchObject({ workers: 1, fullyParallel: false });
  });

  it('the container: other engines added; PW_CHROMIUM=visual keeps only the gallery on Chromium', async () => {
    const all = await loadConfig({ PW_ALL_BROWSERS: '1' });
    expect(names(all)).toEqual(expect.arrayContaining(['chromium', 'firefox', 'webkit', 'iphone', 'text-200']));
    const cross = await loadConfig({ PW_ALL_BROWSERS: '1', PW_CHROMIUM: 'visual' });
    expect(names(cross)).toEqual(['chromium', 'firefox', 'webkit', 'iphone']);
    expect(project(cross, 'chromium').testMatch).toBe('**/gallery/gallery.spec.ts');
  });

  it('a rebrand run ignores the default brand screenshots and builds in its own lane', async () => {
    const config = await loadConfig({ BRAND_FILE: 'tests/fixtures/brands/rebrand.ts', E2E_LANE: 'x' });
    expect(config.default.ignoreSnapshots).toBe(true);
    const webServer = asList(config.default.webServer)[0];
    expect(webServer?.command).toContain('--outDir dist/e2e-x-rebrand ');
  });

  it('pins every page to UTC (tests/e2e/clock.ts) unless E2E_TIMEZONE says otherwise', async () => {
    expect((await loadConfig()).default.use?.timezoneId).toBe('UTC');
    expect((await loadConfig({ E2E_TIMEZONE: 'Asia/Tokyo' })).default.use?.timezoneId).toBe('Asia/Tokyo');
    expect((await loadConfig({ E2E_TIMEZONE: 'system' })).default.use).not.toHaveProperty('timezoneId');
    // No project's device descriptor overrides it.
    for (const p of (await loadConfig({ PW_ALL_BROWSERS: '1' })).default.projects ?? []) {
      expect(p.use).not.toHaveProperty('timezoneId');
    }
  });

  it('rejects malformed worker caps', async () => {
    await expect(loadConfig({ PW_WORKERS: 'many' })).rejects.toThrow(/PW_WORKERS/);
    expect((await loadConfig({ PW_WORKERS: '25%' })).default.workers).toBe('25%');
    expect((await loadConfig({ PW_WORKERS: '8' })).default.workers).toBe(8);
  });
});

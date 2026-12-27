/**
 * End-to-end: programmatic `vite build` of a tiny fixture app (tests/fixtures/brands/app) with the default
 * brand and with the rebrand fixture (what BRAND_FILE=tests/fixtures/brands/rebrand.ts selects in
 * vite.config.ts), asserting the emitted HTML, tokens, manifest and art all follow the brand.
 *
 * The default brand is the editable brand file, so every expectation about it is derived from its values
 * (never a literal): rebranding must not break this suite.
 */
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import browserslist from 'browserslist';
import { browserslistToTargets, transform } from 'lightningcss';
import { build, createLogger, type Logger } from 'vite';
import { afterAll, describe, expect, it } from 'vitest';
import { brand as defaultBrand } from '../../brand/brand.config.ts';
import type { BrandConfig, SchemeColor } from '../../brand/types.ts';
import { BROWSERSLIST, BUILD_TARGETS } from '../../config/targets.ts';
import { ICON_HASH_FILE, iconSourceHash, serializeIconRecord, WEB_ICON_DIR } from '../../scripts/lib/icons.ts';
import { brand as rebrand } from '../../tests/fixtures/brands/rebrand.ts';
import { generatedIconSvg, iconSvg, logoSvg, PUBLIC_BRAND_DIR, PUBLIC_ICONS } from './assets.ts';
import { mustParseColor, toCssColor, toHex } from './color.ts';
import { escapeHtml, textDirection } from './html.ts';
import { brandPlugin } from './index.ts';
import { fontFamilyList, LAYER_ORDER, LAYER_STATEMENT } from './tokens.ts';
import type { FontSource } from '../../brand/types.ts';

const repo = path.resolve(import.meta.dirname, '../..');
const fixtureApp = path.join(repo, 'tests/fixtures/brands/app');
const temp = mkdtempSync(path.join(tmpdir(), 'brand-build-'));
const targets = browserslistToTargets(browserslist([...BROWSERSLIST]));

afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});

/** Layer names in order of first appearance (statements and blocks), i.e. the effective cascade order. */
function layerOrder(css: string): string[] {
  const names: string[] = [];
  for (const match of css.matchAll(/@layer\s+([^{;]+)[{;]/g)) {
    for (const name of (match[1] ?? '').split(',').map((part) => part.trim()))
      if (!names.includes(name)) names.push(name);
  }
  return names;
}

/** `name:value` exactly as the minified bundle spells it (same Lightning CSS targets as the build). */
function minified(name: string, value: string): string {
  const { code } = transform({
    filename: 'expected.css',
    code: Buffer.from(`:root{${name}:${value}}`),
    minify: true,
    targets,
  });
  const declaration = /\{(.*)\}/.exec(code.toString())?.[1];
  if (declaration === undefined) throw new Error(`cannot minify ${name}: ${value}`);
  return declaration;
}

/** Emitted logo files: `logo-<hash>.svg` (light) and `logo-dark-<hash>.svg`. */
const isDarkLogo = (file: string): boolean => /^assets\/logo-dark-[\w-]+\.svg$/.test(file);
const isLightLogo = (file: string): boolean => /^assets\/logo-[\w-]+\.svg$/.test(file) && !isDarkLogo(file);

const lightDark = (color: SchemeColor): string =>
  `light-dark(${toCssColor(mustParseColor(color.light))}, ${toCssColor(mustParseColor(color.dark))})`;
const hex = (color: string): string => toHex(mustParseColor(color));
const bundlesFontFiles = (brand: BrandConfig): boolean =>
  Object.values(brand.typography.fonts).some((role) => role.source.kind !== 'system');

interface BuildOutput {
  readonly html: string;
  readonly css: string;
  readonly js: string;
  readonly files: readonly string[];
  readonly warnings: readonly string[];
  readonly read: (file: string) => string;
}

/** Mirrors the brand-relevant parts of vite.config.ts (Lightning CSS, engine targets, never-inline fonts). */
async function buildFixture(brandFile: string, name: string, base = '/', root = fixtureApp): Promise<BuildOutput> {
  const outDir = path.join(temp, name);
  const warnings: string[] = [];
  const customLogger: Logger = {
    ...createLogger('silent'),
    warn: (message) => {
      warnings.push(message);
    },
  };
  await build({
    configFile: false,
    root,
    base,
    logLevel: 'silent',
    customLogger,
    plugins: [brandPlugin({ brandFile: path.resolve(repo, brandFile) })],
    css: { transformer: 'lightningcss', lightningcss: { targets } },
    build: {
      outDir,
      emptyOutDir: true,
      target: [...BUILD_TARGETS],
      cssTarget: [...BUILD_TARGETS],
      cssMinify: 'lightningcss',
      assetsInlineLimit: (file: string) => (/\.(woff2?|ttf|otf)$/i.test(file) ? false : undefined),
      // The warnings asserted below are the configuration's. Rolldown also warns when a build is merely slow
      // (a busy host stalled emptying the out dir for 8 s once): that says nothing about the brand plugin.
      rolldownOptions: { checks: { bundlerTimings: false } },
    },
  });
  const files = readdirSync(outDir, { recursive: true, encoding: 'utf8' }).map((file) =>
    file.split(path.sep).join('/'),
  );
  const read = (file: string): string => readFileSync(path.join(outDir, file), 'utf8');
  const only = (pattern: RegExp): string => {
    const matches = files.filter((file) => pattern.test(file));
    expect(matches, String(pattern)).toHaveLength(1);
    return read(matches[0] ?? '');
  };
  return {
    html: read('index.html'),
    css: only(/^assets\/index-[\w-]+\.css$/),
    js: only(/^assets\/index-[\w-]+\.js$/),
    files,
    warnings,
    read,
  };
}

describe('vite build with the brand plugin', () => {
  let defaults: BuildOutput;
  let rebranded: BuildOutput;

  it('builds the fixture app with the default brand', { timeout: 60_000 }, async () => {
    defaults = await buildFixture('brand/brand.config.ts', 'default');
    const { html, css, files } = defaults;
    const { locale, name } = defaultBrand.app;

    expect(html).toContain(`<title>${escapeHtml(name)}</title>`);
    expect(html).toContain(`<html lang="${escapeHtml(locale)}" dir="${textDirection(locale)}">`);
    // Tokens are imported first, so the bundle opens with the layer order. Lightning CSS's minifier folds the
    // statement into the following blocks (`@layer reset;@layer tokens{…}@layer base{…}@layer features,…;`),
    // so assert the effective order: layer names by first appearance, before any other rule.
    expect(css.startsWith('@layer ')).toBe(true);
    expect(layerOrder(css)).toEqual([...LAYER_ORDER]);
    expect(css).toContain(minified('--color-bg', lightDark(defaultBrand.color.bg)));
    expect(css).toMatch(/\.syn-builtIn\{color:var\(--color-syntax-built-in\)\}/);
    // Brand font files (Fontsource or local) are bundled as hashed files, never inlined: CSP font-src 'self'.
    const fontFiles = files.filter((file) => /^assets\/[\w.-]+\.(?:woff2?|ttf|otf)$/.test(file));
    expect(fontFiles.length > 0).toBe(bundlesFontFiles(defaultBrand));
    if (fontFiles.length > 0) expect(css.indexOf('@font-face')).toBeGreaterThan(css.lastIndexOf('@layer features'));
    expect(css).not.toContain('data:font');
  });

  it('emits theme-boot as an external hashed classic script before every stylesheet and module script', () => {
    const { html, files } = defaults;
    const boot = files.find((file) => /^assets\/theme-boot-[\w-]+\.js$/.test(file));
    expect(boot).toBeDefined();
    const bootTag = `<script src="/${boot ?? ''}"></script>`;
    expect(html).toContain(bootTag);
    const firstModule = html.indexOf('<script type="module"');
    // Vite's own stylesheets (crossorigin) all follow theme-boot; only the layer-order sheet precedes it.
    expect(html.indexOf('<link rel="stylesheet" crossorigin')).toBeGreaterThan(html.indexOf(bootTag));
    expect(firstModule).toBeGreaterThan(html.indexOf(bootTag));
    // CSP: no inline scripts or styles anywhere in the document.
    for (const script of html.match(/<script\b[^>]*>/g) ?? []) expect(script).toMatch(/\ssrc="/);
    expect(html).not.toMatch(/<style\b/);
    expect(html).not.toMatch(/\sstyle="/);
  });

  it("links the unminified layer-order stylesheet as the document's first stylesheet", () => {
    const { html, files, read } = defaults;
    // Lightning CSS folds the order statement inside the bundle; the standalone file keeps it verbatim.
    const layers = files.find((file) => /^assets\/layers-[\w-]+\.css$/.test(file));
    expect(layers).toBeDefined();
    expect(read(layers ?? '').trim()).toBe(LAYER_STATEMENT);
    const firstStylesheet = /<link rel="stylesheet"[^>]*href="([^"]+)"/.exec(html)?.[1];
    expect(firstStylesheet).toBe(`/${layers ?? ''}`);
  });

  it('preloads the sans and display Latin faces, each only when the brand bundles it from Fontsource', () => {
    const { html, files } = defaults;
    const preloads = [...html.matchAll(/<link rel="preload" as="font"[^>]*href="\/([^"]+)"/g)].map((match) => match[1]);
    // Widened on purpose: the test must hold for any brand, not just the default's literal font sources.
    const expected = (['sans', 'display'] as const).flatMap((role) => {
      const source = defaultBrand.typography.fonts[role].source as FontSource;
      return source.kind === 'fontsource' ? [source.package.split('/').pop() ?? ''] : [];
    });
    expect(preloads).toHaveLength(new Set(expected).size);
    for (const [index, family] of [...new Set(expected)].entries()) {
      const preload = preloads[index];
      expect(files).toContain(preload);
      expect(preload).toMatch(new RegExp(`(?:^|/)${family}-latin-\\w+-normal-[\\w-]+\\.woff2$`));
    }
  });

  it('emits the icon, logos and manifest and wires virtual:brand-assets to the emitted files', () => {
    const { html, js, files, read } = defaults;
    const icon = files.find((file) => /^assets\/icon-[\w-]+\.svg$/.test(file)) ?? '';
    const logo = files.find(isLightLogo) ?? '';
    const logoDark = files.find(isDarkLogo) ?? '';
    expect(icon).not.toBe('');
    expect(logo).not.toBe('');
    // The brand's own art when it overrides it, else the art generated from its accent pairs.
    const readAsset = (file: string): string => readFileSync(path.join(repo, 'brand/assets', file), 'utf8');
    expect(read(icon)).toBe(iconSvg(defaultBrand, readAsset));
    expect(read(logo)).toBe(logoSvg(defaultBrand, readAsset, 'light'));
    expect(read(logoDark)).toBe(logoSvg(defaultBrand, readAsset, 'dark'));
    expect(html).toContain(`<link rel="icon" href="/${icon}" type="image/svg+xml" />`);
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(js).toContain(`/${icon}`);
    expect(js).toContain(`/${logo}`);
    const manifest = JSON.parse(read('manifest.webmanifest')) as { name: string; icons: { src: string }[] };
    expect(manifest.name).toBe(defaultBrand.app.name);
    expect(manifest.icons[0]?.src).toBe(`/${icon}`);
  });

  it('rebuilds with the rebrand fixture: identity, tokens, fonts and art all change', { timeout: 60_000 }, async () => {
    rebranded = await buildFixture('tests/fixtures/brands/rebrand.ts', 'rebrand');
    const { html, css, files, read } = rebranded;
    const { locale, name } = rebrand.app;

    expect(html).toContain(`<title>${escapeHtml(name)}</title>`);
    expect(html).not.toContain(escapeHtml(defaultBrand.app.name));
    expect(html).toContain(`<html lang="${escapeHtml(locale)}" dir="${textDirection(locale)}">`);
    expect(html).toContain(`content="${hex(rebrand.color.bg.light)}"`);
    expect(css).toContain(minified('--color-bg', lightDark(rebrand.color.bg)));
    expect(css).not.toContain(minified('--color-bg', lightDark(defaultBrand.color.bg)));
    const { sans } = rebrand.typography.fonts;
    expect(css).toContain(minified('--font-sans', fontFamilyList(sans.family, sans.fallback)));
    // System fonts: no font files at all.
    expect(files.some((file) => /\.(?:woff2?|ttf|otf)$/.test(file))).toBe(false);
    const bootFile = files.find((file) => /^assets\/theme-boot-[\w-]+\.js$/.test(file)) ?? '';
    // The rebrand's breakpoints, baked into the boot script (it scales them with the text size at run time).
    expect(read(bootFile)).toContain(`var MEDIUM_PX = ${String(rebrand.breakpoints.medium)};`);
    expect(read(bootFile)).toContain(`var EXPANDED_PX = ${String(rebrand.breakpoints.expanded)};`);
    const iconFile = files.find((file) => /^assets\/icon-[\w-]+\.svg$/.test(file)) ?? '';
    expect(read(iconFile)).toContain(`fill="${hex(rebrand.color.accent.light)}"`);
    expect(iconFile).not.toBe(defaults.files.find((file) => /^assets\/icon-[\w-]+\.svg$/.test(file)));
  });

  it('honours a relative base for every generated URL', { timeout: 60_000 }, async () => {
    const relative = await buildFixture('brand/brand.config.ts', 'relative', './');
    expect(relative.html).toMatch(/<script src="\.\/assets\/theme-boot-[\w-]+\.js"><\/script>/);
    expect(relative.html).toContain('<link rel="manifest" href="./manifest.webmanifest" />');
    const manifest = JSON.parse(relative.read('manifest.webmanifest')) as {
      start_url: string;
      icons: { src: string }[];
    };
    expect(manifest.start_url).toBe('.');
    expect(manifest.icons[0]?.src).toMatch(/^\.\/assets\/icon-[\w-]+\.svg$/);
  });

  describe('a self-contained project with local fonts and rasterized PNG icons', () => {
    // App files + brands whose sans font lives under <brand dir>/assets/fonts, all inside the Vite root, plus the
    // PNGs and source hash brand-sync writes (public/brand/, brand/.icon-source.sha256).
    const root = path.join(temp, 'project-root');
    const brandDir = path.join(root, 'brand');
    const pngDir = path.join(root, 'public', PUBLIC_BRAND_DIR);
    const localBrand: BrandConfig = {
      ...rebrand,
      typography: {
        ...rebrand.typography,
        fonts: {
          ...rebrand.typography.fonts,
          sans: {
            family: 'Fixture Sans',
            fallback: ['system-ui', 'sans-serif'],
            source: { kind: 'local', files: [{ file: 'fixture-sans.woff2', weight: '100 900', style: 'normal' }] },
          },
        },
      },
    };
    /** Same project, another brand (what BRAND_FILE selects): a different accent, so a different icon. */
    const otherBrand: BrandConfig = {
      ...localBrand,
      // Its tint too: a tint left on the old accent's hue is a warning (brand.schema.ts tintWarnings).
      color: {
        ...localBrand.color,
        accent: localBrand.color.danger,
        accentSubtle: localBrand.color.dangerSubtle,
        focusRing: localBrand.color.danger,
      },
    };
    const writeBrandFile = (file: string, brand: BrandConfig): string => {
      const target = path.join(brandDir, file);
      writeFileSync(target, `export const brand = ${JSON.stringify(brand)};\n`);
      return target;
    };
    /** What brand-sync leaves behind after rasterizing `brand`'s icon: the PNGs and its record of them. */
    const syncIcons = (brand: BrandConfig): void => {
      mkdirSync(pngDir, { recursive: true });
      const outputs = new Map<string, string>();
      for (const icon of PUBLIC_ICONS) {
        const bytes = `PNG ${icon.file}`;
        writeFileSync(path.join(pngDir, icon.file), bytes);
        outputs.set(`${WEB_ICON_DIR}/${icon.file}`, createHash('sha256').update(bytes).digest('hex'));
      }
      writeFileSync(
        path.join(root, ICON_HASH_FILE),
        serializeIconRecord(iconSourceHash(generatedIconSvg(brand)), outputs),
      );
    };
    let project: BuildOutput;

    it('builds', { timeout: 60_000 }, async () => {
      mkdirSync(path.join(brandDir, 'assets/fonts'), { recursive: true });
      for (const file of ['index.html', 'main.js']) copyFileSync(path.join(fixtureApp, file), path.join(root, file));
      writeFileSync(path.join(brandDir, 'assets/fonts/fixture-sans.woff2'), 'wOF2 fixture bytes (never parsed)');
      syncIcons(localBrand);
      project = await buildFixture(writeBrandFile('brand.config.ts', localBrand), 'project', '/', root);
      expect(project.warnings).toEqual([]);
    });

    it('bundles local brand fonts as hashed, never-inlined assets', () => {
      const { css, files } = project;
      const font = files.find((file) => /^assets\/fixture-sans-[\w-]+\.woff2$/.test(file));
      expect(font).toBeDefined();
      expect(css).toMatch(
        new RegExp(`@font-face\\{font-family:Fixture Sans;src:url\\(/${font ?? ''}\\) ?format\\("woff2"\\)`),
      );
      expect(css).toMatch(/--font-sans:["']Fixture Sans["'], ?system-ui, ?sans-serif/);
    });

    it('links the PNG favicon and apple-touch-icon and lists the manifest PNGs when brand-sync generated them', () => {
      const { html, read, files } = project;
      expect(html).toContain('<link rel="icon" href="/brand/icon-32.png" type="image/png" sizes="32x32" />');
      expect(html).toContain(
        '<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png" type="image/png" sizes="180x180" />',
      );
      expect(files).toContain('brand/icon-512.png');
      const manifest = JSON.parse(read('manifest.webmanifest')) as { icons: { src: string; sizes: string }[] };
      expect(manifest.icons.map((icon) => [icon.src, icon.sizes])).toEqual([
        [expect.stringMatching(/^\/assets\/icon-[\w-]+\.svg$/), 'any'],
        ['/brand/icon-192.png', '192x192'],
        ['/brand/icon-512.png', '512x512'],
      ]);
    });

    it.each([
      [
        'another brand (a BRAND_FILE build)',
        'other-brand',
        () => {
          syncIcons(localBrand);
        },
      ],
      [
        'no recorded hash at all',
        'no-hash',
        () => {
          rmSync(path.join(root, ICON_HASH_FILE));
        },
      ],
    ])(
      'neither links nor ships PNGs rasterized from %s, and says why',
      { timeout: 60_000 },
      async (_, outName, prepare) => {
        prepare();
        writeFileSync(path.join(pngDir, 'notes.txt'), 'kept: not a brand PNG');
        const stale = await buildFixture(writeBrandFile('other.ts', otherBrand), outName, '/', root);
        expect(stale.html).not.toContain('.png');
        const manifest = JSON.parse(stale.read('manifest.webmanifest')) as { icons: { type: string }[] };
        expect(manifest.icons.map((icon) => icon.type)).toEqual(['image/svg+xml']);
        expect(stale.files.filter((file) => file.endsWith('.png'))).toEqual([]);
        expect(stale.files).toContain('brand/notes.txt');
        expect(stale.warnings).toEqual([
          expect.stringMatching(/were not rasterized from the active brand's icon.*pnpm brand:sync/),
        ]);
        // The svg icon still follows the active brand.
        const icon = stale.files.find((file) => /^assets\/icon-[\w-]+\.svg$/.test(file)) ?? '';
        expect(stale.read(icon)).toContain(`fill="${hex(otherBrand.color.accent.light)}"`);
        expect(existsSync(path.join(pngDir, 'icon-512.png'))).toBe(true);
        rmSync(path.join(pngDir, 'notes.txt'));
      },
    );
    it(
      'drops a PNG replaced after brand-sync recorded it, keeping the verified ones',
      { timeout: 60_000 },
      async () => {
        syncIcons(localBrand);
        writeFileSync(path.join(pngDir, 'icon-192.png'), 'PNG pasted in by hand');
        const partial = await buildFixture(path.join(brandDir, 'brand.config.ts'), 'replaced', '/', root);
        expect(partial.html).toContain('href="/brand/icon-32.png"');
        const manifest = JSON.parse(partial.read('manifest.webmanifest')) as { icons: { src: string }[] };
        expect(manifest.icons.map((icon) => icon.src)).toEqual([
          expect.stringMatching(/\.svg$/),
          '/brand/icon-512.png',
        ]);
        expect(partial.files).not.toContain('brand/icon-192.png');
        expect(partial.warnings).toEqual([
          expect.stringContaining("{icon-192.png} were not rasterized from the active brand's icon (they differ from"),
        ]);
      },
    );
  });

  describe('logo overrides', () => {
    const root = path.join(temp, 'logo-root');
    const assetsDir = path.join(root, 'brand/assets');
    const light =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 1"><rect width="2" height="1" fill="#123456"/></svg>\n';
    const dark =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 1"><rect width="2" height="1" fill="#fedcba"/></svg>\n';
    /** The fixture page, with an entry that uses every virtual module and every virtual:brand-assets export. */
    const writeApp = (): void => {
      mkdirSync(assetsDir, { recursive: true });
      copyFileSync(path.join(fixtureApp, 'index.html'), path.join(root, 'index.html'));
      writeFileSync(
        path.join(root, 'main.js'),
        [
          "import 'virtual:brand-tokens.css';",
          "import 'virtual:brand-fonts';",
          "import { iconUrl, logoUrl, logoDarkUrl } from 'virtual:brand-assets';",
          "document.getElementById('root')?.setAttribute('data-brand-art', [iconUrl, logoUrl, logoDarkUrl].join(' '));",
          '',
        ].join('\n'),
      );
      writeFileSync(path.join(assetsDir, 'logo.svg'), light);
      writeFileSync(path.join(assetsDir, 'logo-dark.svg'), dark);
    };
    const buildWith = async (assets: BrandConfig['assets'], name: string): Promise<BuildOutput> => {
      const brandFile = path.join(root, 'brand', `${name}.ts`);
      writeFileSync(brandFile, `export const brand = ${JSON.stringify({ ...rebrand, assets })};\n`);
      return buildFixture(brandFile, name, '/', root);
    };

    it("ships each scheme's override and references both from JS", { timeout: 60_000 }, async () => {
      writeApp();
      const out = await buildWith({ logoSvg: 'logo.svg', logoDarkSvg: 'logo-dark.svg' }, 'logo-both');
      const logo = out.files.find(isLightLogo) ?? '';
      const logoDark = out.files.find(isDarkLogo) ?? '';
      expect(out.read(logo)).toBe(light);
      expect(out.read(logoDark)).toBe(dark);
      expect(out.js).toContain(`/${logo}`);
      expect(out.js).toContain(`/${logoDark}`);
      // Nothing else: the generated bubble is not shipped next to the overrides.
      expect(out.files.filter((file) => file.startsWith('assets/logo')).toSorted()).toEqual(
        [logo, logoDark].toSorted(),
      );
    });

    it('shows a single overridden logo in both schemes', { timeout: 60_000 }, async () => {
      writeApp();
      const out = await buildWith({ logoSvg: 'logo.svg' }, 'logo-single');
      const urls = out.files.filter((file) => /^assets\/logo-[\w-]+\.svg$/.test(file));
      expect(urls.length).toBeGreaterThan(0);
      for (const file of urls) expect(out.read(file)).toBe(light);
      for (const file of urls) expect(out.js).toContain(`/${file}`);
    });
  });

  it('links no PNG icons when none were generated', () => {
    expect(defaults.html).not.toContain('.png');
    expect(JSON.parse(defaults.read('manifest.webmanifest'))).toMatchObject({ icons: [{ type: 'image/svg+xml' }] });
  });

  it('fails the build on an invalid brand with every problem listed', { timeout: 60_000 }, async () => {
    await expect(buildFixture('tests/fixtures/brands/low-contrast.ts', 'low-contrast')).rejects.toThrow(
      /low-contrast\.ts is invalid:[\s\S]*contrast \(light\): fgSubtle/,
    );
  });
});

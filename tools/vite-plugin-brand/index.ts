/**
 * Brand Vite plugin — turns the brand file into everything the web/Tauri frontend needs:
 *  - `virtual:brand-tokens.css`  layer order + design tokens + syntax classes (tokens.ts)
 *  - `virtual:brand-fonts`       Fontsource imports / generated local @font-face (fonts.ts)
 *  - `virtual:brand-assets`      `iconUrl` / `logoUrl` / `logoDarkUrl` (generated or overridden SVGs; assets.ts)
 *  - `virtual:brand-themes`      the user-selectable themes and the reading-font loader (personalize.ts)
 *  - index.html                  identity, theme-color, icons, manifest, theme-boot, boot-error (html.ts)
 *
 * The brand is loaded with a runtime dynamic import (load-brand.ts) so edits hot-update instead of
 * restarting the server, validated at buildStart (errors fail the build, warnings print), and watched
 * together with its local imports. Token-only edits are CSS HMR; anything that changes index.html,
 * theme-boot, fonts or art triggers a full reload.
 *
 * Spike result (Vite 8.3 / Rolldown): the `\0virtual:brand-tokens.css` id goes through Vite's CSS
 * pipeline (Lightning CSS, build extraction into the entry CSS, dev style HMR); no `/@brand/tokens.css`
 * fallback was needed. Covered by dev-server.test.ts and build.test.ts.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { EnvironmentModuleNode, Plugin, ResolvedConfig, ViteDevServer } from 'vite';
import { validateBrand } from '../../brand/brand.schema.ts';
import type { BrandConfig } from '../../brand/types.ts';
// brand-sync owns rasterizing and its record (source hash + per-file hashes); reading it through the same
// module keeps both sides on one definition of "rasterized from this icon".
import { defaultThemeCss } from '../../scripts/brand-default-theme.ts';
import { ICON_HASH_FILE, iconSourceHash, parseIconRecord } from '../../scripts/lib/icons.ts';
import {
  iconSvg,
  logoSvg,
  PUBLIC_BRAND_DIR,
  PUBLIC_ICONS,
  webManifest,
  type ManifestIcon,
  type PublicIcon,
} from './assets.ts';
import { CAPABILITIES } from '../../config/capabilities.ts';
import { appLinkFiles, type AppLinkIds } from './app-links.ts';
import { checkFonts, checkReadingFont, fontsModuleCode, localFontsCss } from './fonts.ts';
import { transformHtml, type HtmlBrandUrls, type HtmlIconLink } from './html.ts';
import { brandAssetsDir, brandDependencies, importBrand, variantsDir } from './load-brand.ts';
import { highContrastProblems, themesModuleCode, type LoadedTheme } from './personalize.ts';
import { generateThemeBoot } from './theme-boot.ts';
import { generateTokensCss, LAYER_STATEMENT } from './tokens.ts';

export interface BrandPluginOptions {
  /** Absolute path to the brand file (honours BRAND_FILE). */
  readonly brandFile: string;
  /** The web manifest's `share_target` (capability `reach.shareTarget`; the e2e build always). */
  readonly shareTarget?: boolean;
  /**
   * The universal / app link files to emit (capability `reach.deepLinks`, web builds; ./app-links.ts): the configured
   * ids (config/app.config.ts › DEEP_LINKS). Absent: none.
   */
  readonly appLinks?: Omit<AppLinkIds, 'identifier'>;
  /**
   * The storage keys the pre-paint theme-boot reads (default: config/storage-keys.ts `STORAGE_KEYS`). The hub build
   * passes its prefixed ones (`storageKeysFor(HUB.storagePrefix)`): this plugin runs in Node, where the build-time
   * constant that picks them is not defined.
   */
  readonly storageKeys?: { readonly theme: string; readonly personalize: string };
}

const TOKENS_ID = 'virtual:brand-tokens.css';
const FONTS_ID = 'virtual:brand-fonts';
const FONTS_LOCAL_ID = 'virtual:brand-fonts-local.css';
const ASSETS_ID = 'virtual:brand-assets';
const THEMES_ID = 'virtual:brand-themes';
/**
 * The kit's default theme (`--cc-*` tokens, layer `tokens.default`) for the ACTIVE brand: the same generator brand-sync
 * writes to packages/ui/src/theme/default.css, so a BRAND_FILE build never ships the default brand's committed copy.
 */
const DEFAULT_THEME_ID = 'virtual:brand-default-theme.css';
const VIRTUAL_IDS = [TOKENS_ID, DEFAULT_THEME_ID, FONTS_ID, FONTS_LOCAL_ID, ASSETS_ID, THEMES_ID] as const;
const RESOLVED = (id: string): string => `\0${id}`;

/** Dev-server URLs (under base) for generated files; build emits hashed assets instead. */
const DEV_FILES = {
  // The cascade-layer order on its own: linked FIRST in <head>, outside Vite's CSS pipeline, because
  // Lightning CSS minification collapses an order statement that later rules also declare
  // (`@layer reset, tokens, …;` → `@layer reset;`), which would leave the order to rule appearance.
  layers: { name: 'layers.css', type: 'text/css; charset=utf-8' },
  themeBoot: { name: 'theme-boot.js', type: 'text/javascript; charset=utf-8' },
  icon: { name: 'icon.svg', type: 'image/svg+xml' },
  logo: { name: 'logo.svg', type: 'image/svg+xml' },
  logoDark: { name: 'logo-dark.svg', type: 'image/svg+xml' },
  manifest: { name: 'manifest.webmanifest', type: 'application/manifest+json' },
} as const;
type GeneratedFile = keyof typeof DEV_FILES;
/** Generated files index.html links directly (the logos are only reachable through virtual:brand-assets). */
type PageFile = 'layers' | 'themeBoot' | 'icon';
/** `virtual:brand-assets` exports → the generated file each one is the URL of. */
const ASSET_EXPORTS = [
  ['iconUrl', 'icon'],
  ['logoUrl', 'logo'],
  ['logoDarkUrl', 'logoDark'],
] as const satisfies readonly (readonly [string, GeneratedFile])[];
const DEV_DIR = '@brand/';
const MANIFEST_FILE = 'manifest.webmanifest';

interface BrandOutputs {
  readonly brand: BrandConfig;
  readonly warnings: readonly string[];
  readonly tokensCss: string;
  readonly defaultTheme: string;
  readonly fontsModule: string;
  readonly localFontsCss: string;
  readonly icon: string;
  readonly logo: string;
  readonly logoDark: string;
  readonly themeBoot: string;
  readonly themesModule: string;
  /** The selectable variants' files (watched in dev). */
  readonly themeFiles: readonly string[];
  readonly layers: string;
  /** Everything index.html depends on; a change here needs a full reload rather than CSS HMR. */
  readonly pageKey: string;
}

class BrandError extends Error {
  readonly problems: readonly string[];
  constructor(file: string, problems: readonly string[]) {
    super(`[brand] ${file} is invalid:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    this.name = 'BrandError';
    this.problems = problems;
  }
}

const shortHash = (content: string): string => createHash('sha256').update(content).digest('hex').slice(0, 10);

interface PublicPng extends PublicIcon {
  readonly url: string;
}

interface PublicPngs {
  /** PNGs to link: present and rasterized from the active icon. */
  readonly linked: readonly PublicPng[];
  /** PNGs present but rasterized from another icon (another brand, or the art changed without brand:sync). */
  readonly stale: readonly string[];
}

const isAbsoluteBase = (base: string): boolean => base.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(base);

/** URL for an output file under Vite's base; a relative base yields `./file` like Vite's own tags. */
function underBase(base: string, file: string): string {
  const prefix = isAbsoluteBase(base) ? base : base === '' || base === '.' ? './' : base;
  return `${prefix.endsWith('/') ? prefix : `${prefix}/`}${file}`;
}

/** Roles whose first-screen text is worth preloading: body text (sans) and the page and welcome titles (display). */
const PRELOAD_ROLES = ['sans', 'display'] as const;

/**
 * The built woff2 of a role's Latin, normal-style face (Fontsource names it
 * `<family>-latin-<axis|weight>-normal-<hash>.woff2`); undefined for system/local fonts or when absent.
 */
export function preloadFontFile(
  brand: BrandConfig,
  outputFiles: readonly string[],
  role: (typeof PRELOAD_ROLES)[number] = 'sans',
): string | undefined {
  const source = brand.typography.fonts[role].source;
  if (source.kind !== 'fontsource') return undefined;
  const family = source.package.split('/').pop() ?? '';
  // Fontsource package names are plain slugs; anything else is not a file name we can predict.
  if (!/^[a-z0-9-]+$/.test(family)) return undefined;
  const pattern = new RegExp(`(?:^|/)${family}-latin-\\w+-normal-[\\w-]+\\.woff2$`);
  return outputFiles.find((file) => pattern.test(file));
}

/** The files to preload: the sans face, then the display face (once each; a role may share another's family). */
export function preloadFontFiles(brand: BrandConfig, outputFiles: readonly string[]): string[] {
  const files = PRELOAD_ROLES.map((role) => preloadFontFile(brand, outputFiles, role));
  return [...new Set(files.filter((file): file is string => file !== undefined))];
}

export function brandPlugin(options: BrandPluginOptions): Plugin {
  const brandFile = path.resolve(options.brandFile);
  const assetsDir = brandAssetsDir(brandFile);
  const fontsDir = path.join(assetsDir, 'fonts');
  let config: ResolvedConfig | undefined;
  let devServer: ViteDevServer | undefined;
  let outputs: Promise<BrandOutputs> | undefined;
  let watched: string[] = brandDependencies(brandFile);
  const refs = new Map<GeneratedFile, string>();
  let builtUrls: HtmlBrandUrls | undefined;
  let stalePngs: readonly string[] = [];

  const resolvedConfig = (): ResolvedConfig => {
    if (!config) throw new Error('[brand] plugin used before configResolved');
    return config;
  };

  async function compute(): Promise<BrandOutputs> {
    const root = resolvedConfig().root;
    const brand = await importBrand(brandFile);
    // Validate before generating: generators assume a schema-valid brand, and problems should read as a list.
    const validation = validateBrand(brand);
    const problems = [...validation.errors];
    if (problems.length === 0) problems.push(...checkFonts(brand, root, fontsDir));
    const readAsset = (file: string): string => readFileSync(path.join(assetsDir, file), 'utf8');
    let icon = '';
    let logo = '';
    let logoDark = '';
    try {
      if (problems.length === 0) {
        icon = iconSvg(brand, readAsset);
        logo = logoSvg(brand, readAsset, 'light');
        logoDark = logoSvg(brand, readAsset, 'dark');
      }
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
    const personalize = await loadPersonalization(brand, problems);
    if (problems.length > 0) throw new BrandError(path.relative(root, brandFile) || brandFile, problems);

    const themeBoot = generateThemeBoot(
      brand,
      {
        accessibility: personalize.accessibility,
        readingFont: personalize.readingFont,
        themes: personalize.themes.slice(1).map((theme) => ({
          id: theme.id,
          bg: { light: theme.brand.color.bg.light, dark: theme.brand.color.bg.dark },
        })),
      },
      options.storageKeys,
    );
    // Root-relative URLs (Vite resolves them in CSS in dev and build); a raw absolute path would break on
    // Windows, where `C:/…` parses as a URL scheme. Fonts outside the root go through Vite's /@fs/ prefix.
    const fontUrl = (file: string): string => {
      const absolute = path.join(fontsDir, file);
      const relative = path.relative(root, absolute);
      const inside = relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
      return inside
        ? `/${relative.split(path.sep).join('/')}`
        : `/@fs/${absolute.split(path.sep).join('/').replace(/^\//, '')}`;
    };
    const probe: HtmlBrandUrls = { layers: '', preloadFonts: [], themeBoot: '', icons: [], manifest: '' };
    return {
      brand,
      warnings: validation.warnings,
      tokensCss: generateTokensCss(brand, personalize),
      defaultTheme: defaultThemeCss(brand),
      themesModule: themesModuleCode(personalize.themes, personalize.readingFont),
      themeFiles: personalize.files,
      fontsModule: fontsModuleCode(brand, FONTS_LOCAL_ID),
      localFontsCss: localFontsCss(brand, fontUrl),
      icon,
      logo,
      logoDark,
      themeBoot,
      layers: `${LAYER_STATEMENT}\n`,
      pageKey: [
        transformHtml('<html><head></head><body></body></html>', brand, probe),
        webManifest(brand, [], '/'),
        themeBoot,
        icon,
        logo,
        logoDark,
      ].join('\n'),
    };
  }

  /**
   * The personalisation the build offers (capability group `personalize`): the main brand and every selectable
   * variant it names (each validated like the brand itself, with a high-contrast set that reaches the bar), and
   * whether the accessibility and reading-font blocks are built. Problems go into `problems`.
   */
  async function loadPersonalization(
    brand: BrandConfig,
    problems: string[],
  ): Promise<{ themes: LoadedTheme[]; files: string[]; accessibility: boolean; readingFont: boolean }> {
    const accessibility = CAPABILITIES.personalize.accessibility;
    const reading = brand.personalization?.readingFont;
    const readingFont = accessibility && CAPABILITIES.personalize.readingFont && reading !== undefined;
    if (readingFont) problems.push(...checkReadingFont(brand, resolvedConfig().root, fontsDir));
    if (readingFont && reading.source.kind === 'local') {
      problems.push(
        'personalization.readingFont: use a Fontsource package or a system font (local files are not lazy-loaded)',
      );
    }
    const themes: LoadedTheme[] = [{ id: 'default', brand }];
    const files: string[] = [];
    const names = CAPABILITIES.personalize.themes ? (brand.personalization?.themes ?? []) : [];
    for (const name of names) {
      const file = path.join(variantsDir(brandFile), `${name}.ts`);
      // `pnpm brand:use <name>` previews a variant as the brand: it is the main brand then, not a second theme.
      if (path.resolve(file) === brandFile) continue;
      if (!existsSync(file)) {
        problems.push(`personalization.themes: '${name}' has no brand/variants/${name}.ts`);
        continue;
      }
      files.push(file);
      try {
        const variant = await importBrand(file);
        const result = validateBrand(variant);
        problems.push(...result.errors.map((error) => `personalization.themes: '${name}': ${error}`));
        if (result.errors.length === 0) themes.push({ id: name, brand: variant });
      } catch (error) {
        problems.push(`personalization.themes: '${name}': ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (accessibility && problems.length === 0) problems.push(...themes.flatMap(highContrastProblems));
    return { themes, files, accessibility, readingFont };
  }

  function load(): Promise<BrandOutputs> {
    outputs ??= compute().then((result) => {
      for (const warning of result.warnings)
        resolvedConfig().logger.warn(`[brand] warning: ${warning}`, { timestamp: true });
      return result;
    });
    return outputs;
  }

  /** Re-scans the brand's local imports and art overrides (they can change with any edit) and watches them. */
  function trackDependencies(brand: BrandConfig, themeFiles: readonly string[]): void {
    const { iconSvg: icon, logoSvg: logo, logoDarkSvg: logoDark } = brand.assets;
    const overrides = [icon, logo, logoDark].filter((file): file is string => file !== undefined);
    watched = [...brandDependencies(brandFile), ...overrides.map((file) => path.join(assetsDir, file)), ...themeFiles];
    devServer?.watcher.add(watched);
  }

  let staleWarned = false;

  /**
   * PNGs brand-sync rasterized into <publicDir>/brand/. A PNG is referenced only when it is present AND provably
   * rasterized from the active icon: brand-sync's record (<root>/brand/.icon-source.sha256) must name this
   * icon's source hash and that file's current sha256. Anything else is another brand's art (a BRAND_FILE
   * build), art from before an edit without brand:sync, or a hand-replaced file.
   */
  function publicPngs(icon: string): PublicPngs {
    const { publicDir, base, root } = resolvedConfig();
    if (!publicDir) return { linked: [], stale: [] };
    const fileOf = (png: PublicIcon): string => path.join(publicDir, PUBLIC_BRAND_DIR, png.file);
    const present = PUBLIC_ICONS.filter((png) => existsSync(fileOf(png)));
    if (present.length === 0) return { linked: [], stale: [] };
    let text: string | undefined;
    try {
      text = readFileSync(path.join(root, ICON_HASH_FILE), 'utf8');
    } catch {
      text = undefined;
    }
    const record = parseIconRecord(text);
    const sameIcon = record.source === iconSourceHash(icon);
    const verified = (png: PublicIcon): boolean => {
      const key = path.relative(root, fileOf(png)).split(path.sep).join('/');
      return (
        sameIcon &&
        record.outputs.get(key) ===
          createHash('sha256')
            .update(readFileSync(fileOf(png)))
            .digest('hex')
      );
    };
    const linked = present.filter(verified);
    const stale = present.filter((png) => !linked.includes(png)).map((png) => png.file);
    if (stale.length === 0) staleWarned = false;
    else if (!staleWarned) {
      staleWarned = true;
      const where = path.relative(root, path.join(publicDir, PUBLIC_BRAND_DIR)) || PUBLIC_BRAND_DIR;
      const why =
        record.source === undefined
          ? `${ICON_HASH_FILE} is missing`
          : sameIcon
            ? `they differ from the hashes recorded in ${ICON_HASH_FILE}`
            : `${ICON_HASH_FILE} records a different icon`;
      const build = resolvedConfig().command === 'build';
      resolvedConfig().logger.warn(
        `[brand] ${where}/{${stale.join(',')}} were not rasterized from the active brand's icon (${why}); ` +
          `they are not linked${build ? ' and are left out of the build output' : ''}. Run \`pnpm brand:sync\` to regenerate them.`,
        { timestamp: true },
      );
    }
    return {
      linked: linked.map((png) => ({ ...png, url: underBase(base, `${PUBLIC_BRAND_DIR}/${png.file}`) })),
      stale,
    };
  }

  function pageUrls(
    urlOf: (file: PageFile) => string,
    manifestUrl: string,
    pngs: PublicPngs,
    preloadFonts: readonly string[] = [],
  ): HtmlBrandUrls {
    return {
      layers: urlOf('layers'),
      preloadFonts,
      themeBoot: urlOf('themeBoot'),
      icons: [
        { rel: 'icon', href: urlOf('icon'), type: 'image/svg+xml' },
        ...pngs.linked.flatMap((png): HtmlIconLink[] =>
          png.rel === null
            ? []
            : [{ rel: png.rel, href: png.url, sizes: `${String(png.size)}x${String(png.size)}`, type: 'image/png' }],
        ),
      ],
      manifest: manifestUrl,
    };
  }

  function manifestIcons(iconUrl: string, pngs: PublicPngs): ManifestIcon[] {
    return [
      { src: iconUrl, sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      ...pngs.linked
        .filter((png) => png.manifest)
        .map((png) => ({
          src: png.url,
          sizes: `${String(png.size)}x${String(png.size)}`,
          type: 'image/png',
          purpose: 'any',
        })),
    ];
  }

  /**
   * Only the app's own pages are branded. Tools that serve their own HTML through this Vite server (the
   * Vitest browser-mode tester/orchestrator pages live in node_modules) must stay untouched.
   */
  function isAppHtml(filename: string): boolean {
    const relative = path.relative(resolvedConfig().root, filename);
    return (
      !relative.startsWith('..') && !path.isAbsolute(relative) && !relative.split(/[\\/]/).includes('node_modules')
    );
  }

  const devUrl = (file: GeneratedFile, content: string): string =>
    `${underBase(resolvedConfig().base, `${DEV_DIR}${DEV_FILES[file].name}`)}?v=${shortHash(content)}`;

  return {
    name: 'app:brand',

    configResolved(resolved) {
      config = resolved;
    },

    async buildStart() {
      const result = await load().catch((error: unknown) =>
        this.error(error instanceof Error ? error.message : String(error)),
      );
      trackDependencies(result.brand, result.themeFiles);
      if (resolvedConfig().command !== 'build' || this.environment.config.consumer !== 'client') return;
      for (const file of watched) this.addWatchFile(file);
      refs.set('icon', this.emitFile({ type: 'asset', name: 'icon.svg', source: result.icon }));
      refs.set('logo', this.emitFile({ type: 'asset', name: 'logo.svg', source: result.logo }));
      refs.set('logoDark', this.emitFile({ type: 'asset', name: 'logo-dark.svg', source: result.logoDark }));
      refs.set('themeBoot', this.emitFile({ type: 'asset', name: 'theme-boot.js', source: result.themeBoot }));
      refs.set('layers', this.emitFile({ type: 'asset', name: 'layers.css', source: result.layers }));
    },

    watchChange(id) {
      // `vite build --watch` only: reload the brand on the next build. The dev server also calls this
      // hook, but there hotUpdate owns reloading (it needs the previous outputs to pick HMR vs. reload).
      if (resolvedConfig().command === 'build' && watched.includes(path.resolve(id))) outputs = undefined;
    },

    resolveId: {
      filter: { id: /^virtual:brand-(?:tokens\.css|default-theme\.css|fonts|fonts-local\.css|assets|themes)$/ },
      handler(id) {
        // The stylesheets and the fonts module are imported for their effect alone (`import 'virtual:…'`), so
        // they say so explicitly: package.json `sideEffects` cannot name a virtual id, and a bundler that guessed
        // "side-effect free" would drop the design tokens. brand-assets only exports URLs.
        return { id: RESOLVED(id), moduleSideEffects: id !== ASSETS_ID && id !== THEMES_ID };
      },
    },

    load: {
      filter: { id: /^\0virtual:brand-/ },
      async handler(id) {
        const result = await load();
        switch (id) {
          case RESOLVED(TOKENS_ID):
            return result.tokensCss;
          case RESOLVED(DEFAULT_THEME_ID):
            return result.defaultTheme;
          case RESOLVED(FONTS_ID):
            return result.fontsModule;
          case RESOLVED(FONTS_LOCAL_ID):
            return result.localFontsCss;
          case RESOLVED(THEMES_ID):
            return result.themesModule;
          case RESOLVED(ASSETS_ID): {
            // Build: Vite's asset plugin resolves Rolldown file-URL references to base-aware public URLs.
            const build = resolvedConfig().command === 'build';
            return ASSET_EXPORTS.map(([name, file]) => {
              const url = build
                ? `import.meta.ROLLDOWN_FILE_URL_${refs.get(file) ?? ''}`
                : JSON.stringify(devUrl(file, result[file]));
              return `export const ${name} = ${url};\n`;
            }).join('');
          }
          default:
            return null;
        }
      },
    },

    configureServer(server) {
      devServer = server;
      server.watcher.add(watched);
      const prefix = underBase(server.config.base, DEV_DIR);
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0] ?? '';
        if (!pathname.startsWith(prefix)) {
          next();
          return;
        }
        const entry = Object.entries(DEV_FILES).find(([, file]) => pathname === `${prefix}${file.name}`);
        if (!entry) {
          next();
          return;
        }
        const key = entry[0] as GeneratedFile;
        load().then(
          (result) => {
            const body =
              key === 'manifest'
                ? webManifest(
                    result.brand,
                    manifestIcons(devUrl('icon', result.icon), publicPngs(result.icon)),
                    server.config.base,
                    { share: options.shareTarget === true },
                  )
                : result[key];
            res.setHeader('Content-Type', DEV_FILES[key].type);
            res.setHeader('Cache-Control', 'no-cache');
            res.end(body);
          },
          (error: unknown) => {
            next(error);
          },
        );
      });
    },

    async hotUpdate({ file, modules }) {
      if (this.environment.name !== 'client' || !watched.includes(path.resolve(file))) return;
      const previous = await outputs?.catch(() => undefined);
      outputs = undefined;
      let next: BrandOutputs;
      try {
        next = await load();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        resolvedConfig().logger.error(message, { timestamp: true });
        this.environment.hot.send({ type: 'error', err: { message, stack: '' } });
        return [];
      }
      trackDependencies(next.brand, next.themeFiles);
      resolvedConfig().logger.info(`[brand] reloaded ${path.basename(brandFile)}`, { timestamp: true });

      const graph = this.environment.moduleGraph;
      const virtual = VIRTUAL_IDS.map((id) => graph.getModuleById(RESOLVED(id))).filter(
        (mod): mod is EnvironmentModuleNode => mod !== undefined,
      );
      for (const mod of virtual) graph.invalidateModule(mod);

      // No previous outputs (first load or a failed one) also counts as a page change.
      const pageChanged =
        previous?.pageKey !== next.pageKey ||
        previous.fontsModule !== next.fontsModule ||
        previous.themesModule !== next.themesModule ||
        previous.localFontsCss !== next.localFontsCss;
      if (pageChanged) {
        this.environment.hot.send({ type: 'full-reload', path: '*' });
        return [];
      }
      // Token-only change: the CSS module is self-accepting, so this is a style swap without reload.
      const tokens = graph.getModuleById(RESOLVED(TOKENS_ID));
      const theme = graph.getModuleById(RESOLVED(DEFAULT_THEME_ID));
      return [
        ...modules,
        ...(tokens === undefined || previous.tokensCss === next.tokensCss ? [] : [tokens]),
        ...(theme === undefined || previous.defaultTheme === next.defaultTheme ? [] : [theme]),
      ];
    },

    transformIndexHtml: {
      // Default order: in build this runs after Vite has bundled and injected its own tags, so the URLs we
      // insert are final and Vite's HTML asset processing never touches them.
      async handler(html, ctx) {
        if (!isAppHtml(ctx.filename)) return undefined;
        const result = await load();
        if (resolvedConfig().command === 'build') {
          if (!builtUrls) throw new Error('[brand] transformIndexHtml ran before generateBundle');
          return transformHtml(html, result.brand, builtUrls);
        }
        const manifest = `${underBase(resolvedConfig().base, `${DEV_DIR}${DEV_FILES.manifest.name}`)}?v=${shortHash(result.pageKey)}`;
        return transformHtml(
          html,
          result.brand,
          pageUrls((file) => devUrl(file, result[file]), manifest, publicPngs(result.icon)),
        );
      },
    },

    async generateBundle(_options, bundle) {
      // Runs before Vite's own HTML generateBundle (plugin order), which applies transformIndexHtml.
      if (this.environment.config.consumer !== 'client') return;
      const result = await load();
      const { base } = resolvedConfig();
      const urlOf = (file: GeneratedFile): string => underBase(base, this.getFileName(refs.get(file) ?? ''));
      const pngs = publicPngs(result.icon);
      stalePngs = pngs.stale;
      // The manifest sits at the output root, so relative-base URLs inside it resolve like the page's.
      this.emitFile({
        type: 'asset',
        fileName: MANIFEST_FILE,
        source: webManifest(result.brand, manifestIcons(urlOf('icon'), pngs), isAbsoluteBase(base) ? base : '.', {
          share: options.shareTarget === true,
        }),
      });
      if (options.appLinks !== undefined) {
        for (const file of appLinkFiles({ identifier: result.brand.app.identifier, ...options.appLinks })) {
          this.emitFile({ type: 'asset', ...file });
        }
      }
      const preload = preloadFontFiles(result.brand, Object.keys(bundle));
      builtUrls = pageUrls(
        urlOf,
        underBase(base, MANIFEST_FILE),
        pngs,
        preload.map((file) => underBase(base, file)),
      );
    },

    writeBundle(options) {
      // Vite copied publicDir into the output before rendering; stale brand PNGs must not ship (another
      // brand's art would still answer at /brand/icon-512.png). Other files under public/brand/ stay.
      if (this.environment.config.consumer !== 'client' || stalePngs.length === 0 || options.dir === undefined) return;
      const dir = path.join(options.dir, PUBLIC_BRAND_DIR);
      for (const file of stalePngs) rmSync(path.join(dir, file), { force: true });
      if (existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir);
    },
  };
}

/**
 * renderSite: the whole site as data, from the brand, the app's config, the site config and the docs. The Vite
 * plugin (site/scripts/plugin.ts) writes the pages for the multi-page build and emits the files; the dev server
 * renders the same output on every request. Deterministic for a given input (assets are content-hashed).
 */
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { CAPABILITIES, type Capabilities } from '../../config/capabilities.ts';
import { FEATURES } from '../../config/features.ts';
import { siteCopy } from '../copy/en.ts';
import { siteConfig } from '../site.config.ts';
import { advertised } from './advertised.ts';
import { loadSiteBrand, REPO_ROOT, type SiteBrand } from './brand.ts';
import { createChrome, type ChromeAssets } from './chrome.ts';
import { loadDocs, SEARCH_INDEX_URL, SEARCH_URL } from './docs.ts';
import { html, toString } from './html.ts';
import { loadIcons } from './icons.ts';
import { headersFile, ogSvg, robotsTxt, sitemapXml, themeBootScript } from './outputs.ts';
import { docsPages } from './pages/docs.ts';
import { landingPage, type ScreenshotAsset } from './pages/landing.ts';
import type { SiteConfig } from './types.ts';

/** URL of the site module (the theme toggle and search; src/client/main.ts) as pages reference it. */
export const MODULE_URL = '/@site/client/main.ts';
export const NOT_FOUND_URL = '/404.html';
/** The OpenGraph image's fixed path (social sites fetch it by URL, so it is not hashed). */
export const OG_PATH = { png: '/og.png', svg: '/og.svg' } as const;

export interface SitePage {
  /** `/`, `/docs/export/`, `/404.html`. */
  readonly url: string;
  readonly html: string;
}

export interface SiteFile {
  /** Output path, no leading slash (`assets/logo-1a2b3c4d5e.svg`, `sitemap.xml`). */
  readonly fileName: string;
  readonly source: string | Uint8Array;
  readonly type: string;
}

export interface SiteOutput {
  readonly pages: readonly SitePage[];
  readonly files: readonly SiteFile[];
  /** The OpenGraph SVG (scripts/og.ts rasterizes it for builds). */
  readonly ogSvg: string;
}

export interface RenderOptions {
  readonly config?: SiteConfig;
  readonly brand?: SiteBrand;
  readonly features?: readonly string[];
  readonly capabilities?: Capabilities;
  /** Which OpenGraph image the pages name (the build passes 'png' once it rendered one). */
  readonly og?: 'png' | 'svg';
  readonly root?: string;
}

/** The output file of a page URL (`/docs/x/` → `docs/x/index.html`). */
export function pageFile(url: string): string {
  if (url.endsWith('.html')) return url.slice(1);
  return `${url.slice(1)}index.html`;
}

const TYPES: Readonly<Record<string, string>> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
};

/** Hashed asset files, named like Vite's own (`assets/<name>-<hash>.<ext>`: cached for a year). */
class Assets {
  readonly files: SiteFile[] = [];
  add(name: string, ext: string, source: string | Uint8Array): string {
    const hash = createHash('sha256').update(source).digest('hex').slice(0, 10);
    const fileName = `assets/${name}-${hash}${ext}`;
    if (!this.files.some((file) => file.fileName === fileName)) {
      this.files.push({ fileName, source, type: TYPES[ext] ?? 'application/octet-stream' });
    }
    return `/${fileName}`;
  }
}

/** Width and height from a PNG's IHDR chunk. */
export function pngSize(data: Uint8Array): { readonly width: number; readonly height: number } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export async function renderSite(options: RenderOptions = {}): Promise<SiteOutput> {
  const config = options.config ?? siteConfig;
  const brand = options.brand ?? (await loadSiteBrand());
  const features = options.features ?? FEATURES;
  const capabilities = options.capabilities ?? CAPABILITIES;
  const root = options.root ?? REPO_ROOT;
  const og = options.og ?? 'svg';
  const copy = siteCopy;
  const assets = new Assets();

  const advertisedFeatures = advertised(config.features, features, capabilities);
  await loadIcons([
    ...advertisedFeatures.map((feature) => feature.icon),
    'download',
    'monitor',
    'apple',
    'globe',
    'search',
    'sun',
    'moon',
  ]);

  const chromeAssets: ChromeAssets = {
    logo: {
      light: assets.add('logo', '.svg', brand.logo.light),
      dark: assets.add('logo-dark', '.svg', brand.logo.dark),
    },
    icon: assets.add('icon', '.svg', brand.icon),
    themeBoot: assets.add('theme-boot', '.js', themeBootScript(brand.brand)),
    module: MODULE_URL,
    og: og === 'png' ? { url: OG_PATH.png, type: 'image/png' } : { url: OG_PATH.svg, type: 'image/svg+xml' },
  };
  const plans = config.pricing.kind === 'plans' ? config.pricing.plans : null;
  const chrome = createChrome({
    copy,
    brand: brand.brand,
    config,
    assets: chromeAssets,
    hasPricing: plans !== null && plans.length > 0,
  });

  /** A committed screenshot as a hashed asset; a missing file is a placeholder, not a broken build. */
  const shot = (file: string | undefined, name: string): ScreenshotAsset | null => {
    if (file === undefined) return null;
    const absolute = path.join(root, file);
    if (!existsSync(absolute)) return null;
    const data = readFileSync(absolute);
    return { src: assets.add(name, '.png', data), ...pngSize(data) };
  };
  const screenshots = advertised(config.screenshots, features, capabilities).map((item) => ({
    ...item,
    lightAsset: shot(item.light, `screenshot-${item.caption}`),
    darkAsset: shot(item.dark, `screenshot-${item.caption}-dark`),
  }));

  const pages: SitePage[] = [];
  pages.push({ url: '/', html: toString(landingPage(chrome, { features: advertisedFeatures, screenshots, plans })) });

  const docs = loadDocs(config, { tableLabel: copy.docs.tableLabel, appName: chrome.appName }, root);
  const site = docsPages(chrome, docs);
  for (const page of site.pages) pages.push({ url: page.url, html: toString(page.html) });

  pages.push({
    url: NOT_FOUND_URL,
    html: toString(
      chrome.page({
        url: NOT_FOUND_URL,
        title: copy.notFound.title,
        current: 'home',
        noindex: true,
        children: html`<section class="c-not-found" aria-labelledby="not-found-title">
          <h1 id="not-found-title">${copy.notFound.title}</h1>
          <p>${copy.notFound.body}</p>
          <p><a class="c-button c-button--primary" href="/">${copy.notFound.home}</a></p>
        </section>`,
      }),
    ),
  });

  const ogImage = ogSvg(brand.brand, brand.icon, { name: chrome.appName, tagline: copy.meta.tagline });
  const listed = pages.filter((page) => page.url !== NOT_FOUND_URL && page.url !== SEARCH_URL);
  const files: SiteFile[] = [
    ...assets.files,
    { fileName: SEARCH_INDEX_URL.slice(1), source: JSON.stringify(site.index), type: TYPES['.json'] ?? '' },
    {
      fileName: 'sitemap.xml',
      source: sitemapXml(listed.map((page) => `${chrome.siteUrl}${page.url}`)),
      type: TYPES['.xml'] ?? '',
    },
    { fileName: 'robots.txt', source: robotsTxt(chrome.siteUrl, config.indexable), type: TYPES['.txt'] ?? '' },
    { fileName: 'og.svg', source: ogImage, type: TYPES['.svg'] ?? '' },
    { fileName: '_headers', source: headersFile(), type: TYPES['.txt'] ?? '' },
  ];
  return { pages, files, ogSvg: ogImage };
}

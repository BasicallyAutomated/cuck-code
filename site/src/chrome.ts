/**
 * What every page shares: the copy, the brand's names and art, the asset URLs, and `page()`, which wraps a page's
 * content in the document (head, header, footer). Built once per render by src/render.ts.
 */
import type { BrandConfig } from '../../brand/types.ts';
import type { SiteCopy } from '../copy/en.ts';
import { Footer } from './components/Footer.ts';
import { Header, type NavLink } from './components/Header.ts';
import { Page } from './components/Page.ts';
import { DOCS_ROOT } from './docs.ts';
import type { SafeHtml } from './html.ts';
import { hex } from './outputs.ts';
import { fill } from './text.ts';
import type { SiteConfig } from './types.ts';
import { textDirection } from '../../tools/vite-plugin-brand/html.ts';

export type NavSection = 'home' | 'features' | 'pricing' | 'docs' | 'download';

export interface ChromeAssets {
  readonly logo: { readonly light: string; readonly dark: string };
  readonly icon: string;
  readonly themeBoot: string;
  readonly module: string;
  readonly og: { readonly url: string; readonly type: string };
}

export interface PageRequest {
  /** Path of the page (`/docs/export/`). */
  readonly url: string;
  /** The page's own title; null for the home page. */
  readonly title: string | null;
  readonly description?: string;
  readonly current: NavSection;
  readonly children: SafeHtml;
  /** Pages search engines should skip (404, search results). */
  readonly noindex?: boolean;
}

export interface Chrome {
  readonly copy: SiteCopy;
  readonly brand: BrandConfig;
  readonly appName: string;
  readonly locale: string;
  readonly siteUrl: string;
  readonly config: SiteConfig;
  readonly assets: ChromeAssets;
  readonly hasPricing: boolean;
  /** Copy with `{appName}` (and any other params) filled. */
  readonly t: (template: string, params?: Readonly<Record<string, string | number>>) => string;
  readonly page: (request: PageRequest) => SafeHtml;
}

export function createChrome(options: {
  readonly copy: SiteCopy;
  readonly brand: BrandConfig;
  readonly config: SiteConfig;
  readonly assets: ChromeAssets;
  readonly hasPricing: boolean;
}): Chrome {
  const { copy, brand, config, assets, hasPricing } = options;
  const appName = brand.app.name;
  const siteUrl = (config.siteUrl ?? brand.app.homepage).replace(/\/+$/, '');
  const t = (template: string, params: Readonly<Record<string, string | number>> = {}): string =>
    fill(template, { appName, ...params });

  const navLinks = (current: NavSection): NavLink[] => [
    { href: '/#features', label: copy.nav.features },
    ...(hasPricing ? [{ href: '/#pricing', label: copy.nav.pricing }] : []),
    { href: DOCS_ROOT, label: copy.nav.docs, current: current === 'docs' },
    { href: '/#download', label: copy.nav.download },
  ];

  const legal: NavLink[] = [
    ...(config.legal.terms === null ? [] : [{ href: config.legal.terms, label: copy.footer.links.terms }]),
    ...(config.legal.privacy === null ? [] : [{ href: config.legal.privacy, label: copy.footer.links.privacy }]),
    ...(config.legal.cookies === null ? [] : [{ href: config.legal.cookies, label: copy.footer.links.cookies }]),
    ...(config.legal.licences === null ? [] : [{ href: config.legal.licences, label: copy.footer.links.licences }]),
  ];

  const footer = Footer({
    label: copy.footer.label,
    groups: [
      { title: copy.footer.product, links: navLinks('home') },
      { title: copy.footer.legal, links: legal },
    ],
    copyright: brand.app.copyright,
  });

  return {
    copy,
    brand,
    appName,
    locale: brand.app.locale,
    siteUrl,
    config,
    assets,
    hasPricing,
    t,
    page: (request) => {
      const title =
        request.title === null
          ? t(copy.meta.homeTitle, { tagline: copy.meta.tagline })
          : t(copy.meta.pageTitle, { page: request.title });
      return Page({
        head: {
          lang: brand.app.locale,
          dir: textDirection(brand.app.locale),
          title,
          description: request.description ?? brand.app.description.long,
          canonical: `${siteUrl}${request.url}`,
          siteName: appName,
          ogImage: {
            url: `${siteUrl}${assets.og.url}`,
            type: assets.og.type,
            width: 1200,
            height: 630,
          },
          themeColor: { light: hex(brand.color.bg.light), dark: hex(brand.color.bg.dark) },
          iconUrl: assets.icon,
          themeBootUrl: assets.themeBoot,
          moduleUrl: assets.module,
          ...(request.noindex === true ? { robots: 'noindex' } : {}),
        },
        skipLabel: copy.skipLink,
        header: Header({
          appName,
          homeLabel: t(copy.nav.home),
          logo: assets.logo,
          navLabel: copy.nav.label,
          links: navLinks(request.current),
          theme: { toDark: copy.theme.toDark, toLight: copy.theme.toLight },
        }),
        footer,
        children: request.children,
      });
    },
  };
}

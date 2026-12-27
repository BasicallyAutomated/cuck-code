/** The shape of site/site.config.ts. Every field is documented where it is set. */
import type { Plan } from '../../src/api/contract/index.ts';
import type { Capabilities } from '../../config/capabilities.ts';
import type { SiteCopy } from '../copy/en.ts';

/**
 * A tab id as the site config names it. A plain string on purpose: `pnpm feature:remove <id>` leaves site.config.ts
 * valid, and a tab config/features.ts does not ship (removed or hidden) simply shows no card or screenshot.
 */
export type FeatureId = string;
export type FeatureCopyKey = keyof SiteCopy['features']['items'];
export type ScreenshotCopyKey = keyof SiteCopy['screenshots']['items'];

/** One feature card on the landing page. */
export interface FeatureSection {
  /** Copy: `features.items.<copy>`. */
  readonly copy: FeatureCopyKey;
  /** A lucide icon file name (node_modules/lucide-react/dist/esm/icons/<icon>.mjs), the app's base icon set. */
  readonly icon: string;
  /** The tab it advertises: the card disappears when config/features.ts no longer ships it. */
  readonly feature?: FeatureId;
  /** The capability it needs (config/capabilities.ts): the card disappears when this answers false. */
  readonly when?: (capabilities: Capabilities) => boolean;
}

/** One screenshot in the strip: committed images (light and dark), or a placeholder when they are missing. */
export interface Screenshot {
  readonly caption: ScreenshotCopyKey;
  /** Repo-relative PNG paths. */
  readonly light: string;
  readonly dark?: string;
  readonly feature?: FeatureId;
  readonly when?: (capabilities: Capabilities) => boolean;
}

export interface DownloadLinks {
  /** Each a URL, or null to hide that button. `{version}` and `{slug}` / `{name}` are filled in. */
  readonly windows: string | null;
  readonly macos: string | null;
  readonly linuxDeb: string | null;
  readonly linuxRpm: string | null;
  /** Where the web app lives. */
  readonly web: string | null;
}

/** A page of the docs site made from a markdown file. */
export interface DocFile {
  /** Repo-relative markdown file. */
  readonly file: string;
  /** URL slug under /docs/ (`getting-started` → /docs/getting-started/). */
  readonly slug: string;
  readonly group: 'guides' | 'tools';
}

export type PricingSource =
  /** No pricing section. */
  | { readonly kind: 'off' }
  /** These plans (the contract's `Plan` shape: the billing API's catalog, as the app shows it). */
  | { readonly kind: 'plans'; readonly plans: readonly Plan[] };

export interface SiteConfig {
  /** The public origin the site is served from (canonical URLs, the sitemap, OpenGraph); null: the brand's homepage. */
  readonly siteUrl: string | null;
  /** Where the source lives, for links to docs that are not on the site. Null: such links render as text. */
  readonly repoUrl: string | null;
  /** The version the download links name. */
  readonly version: string;
  readonly features: readonly FeatureSection[];
  readonly screenshots: readonly Screenshot[];
  readonly pricing: PricingSource;
  readonly downloads: DownloadLinks;
  /** Legal pages (the app's /legal/* routes, or anywhere else); null hides the link. */
  readonly legal: {
    readonly terms: string | null;
    readonly privacy: string | null;
    readonly cookies: string | null;
    readonly licences: string | null;
  };
  readonly docs: {
    readonly files: readonly DocFile[];
    /** The OpenAPI document the API reference is generated from; null: no API reference. */
    readonly openapi: string | null;
    /** OpenAPI tags left out of the reference. */
    readonly hiddenTags: readonly string[];
  };
  /** Whether search engines may index the site (robots.txt). */
  readonly indexable: boolean;
}

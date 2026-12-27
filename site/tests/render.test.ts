/**
 * The site renders from the app's config: a removed tab or a switched-off capability is never advertised, pricing
 * and links follow the site config, and no page carries inline script or style (the CSP allows neither).
 */
import { describe, expect, it } from 'vitest';
import { CAPABILITIES, type Capabilities } from '../../config/capabilities.ts';
import { FEATURES } from '../../config/features.ts';
import { siteCopy } from '../copy/en.ts';
import { siteConfig } from '../site.config.ts';
import { advertised } from '../src/advertised.ts';
import { renderSite, type SiteOutput } from '../src/render.ts';
import type { SiteConfig } from '../src/types.ts';

const landing = (output: SiteOutput): string => output.pages.find((page) => page.url === '/')?.html ?? '';

describe('advertised', () => {
  it('drops a card whose tab is not shipped, and one whose capability is off', () => {
    const items = siteConfig.features;
    // Plain strings: the test holds whatever config/features.ts ships (documents removed too).
    const shipped: readonly string[] = [...FEATURES, 'documents'];
    const withoutDocuments = advertised(
      items,
      shipped.filter((id) => id !== 'documents'),
      CAPABILITIES,
    );
    expect(withoutDocuments.map((item) => item.copy)).not.toContain('documents');
    const canvasOff = { ...CAPABILITIES, chat: { ...CAPABILITIES.chat, canvas: false } } as Capabilities;
    expect(advertised(items, FEATURES, canvasOff).map((item) => item.copy)).not.toContain('canvas');
    expect(advertised(items, FEATURES, CAPABILITIES).map((item) => item.copy)).toContain('canvas');
  });
});

describe('renderSite', () => {
  it('renders the landing page, the docs, the API reference, search and 404', async () => {
    const output = await renderSite();
    const urls = output.pages.map((page) => page.url);
    expect(urls).toEqual(
      expect.arrayContaining(['/', '/docs/', '/docs/export/', '/docs/api/', '/docs/search/', '/404.html']),
    );
    expect(urls.some((url) => url.startsWith('/docs/api/chat'))).toBe(true);
    const names = output.files.map((file) => file.fileName);
    expect(names).toEqual(
      expect.arrayContaining(['sitemap.xml', 'robots.txt', 'search-index.json', 'og.svg', '_headers']),
    );
    for (const page of output.pages) {
      expect(page.html, page.url).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/);
      expect(page.html, page.url).not.toMatch(/<style[\s>]|\sstyle="/);
      expect(page.html.match(/<h1[\s>]/g)?.length, page.url).toBe(1);
    }
  });

  it('never advertises a removed tab', async () => {
    // The shipped tabs plus calendar, so the test holds whatever config/features.ts ships (calendar removed too).
    const shipped: readonly string[] = [...FEATURES, 'calendar'];
    const all = await renderSite({ features: shipped });
    const without = await renderSite({ features: shipped.filter((id) => id !== 'calendar') });
    const title = siteCopy.features.items.calendar.title;
    expect(landing(all)).toContain(title);
    expect(landing(without)).not.toContain(title);
  });

  it('follows the config: pricing off, a hidden legal link, no downloads', async () => {
    const config: SiteConfig = {
      ...siteConfig,
      pricing: { kind: 'off' },
      legal: { ...siteConfig.legal, privacy: null },
      downloads: { windows: null, macos: null, linuxDeb: null, linuxRpm: null, web: null },
    };
    const html = landing(await renderSite({ config }));
    expect(html).not.toContain('id="pricing"');
    expect(html).not.toContain(siteCopy.nav.pricing);
    expect(html).not.toContain(siteCopy.footer.links.privacy);
    expect(html).not.toContain('id="download"');
  });

  it('names the app from the brand and escapes config text', async () => {
    const output = await renderSite({
      config: {
        ...siteConfig,
        siteUrl: 'https://site.example',
        legal: { ...siteConfig.legal, terms: '/terms?a=1&b="2"' },
      },
    });
    const html = landing(output);
    expect(html).toContain('<link rel="canonical" href="https://site.example/"');
    expect(html).toContain('href="/terms?a=1&amp;b=&quot;2&quot;"');
    expect(output.files.find((file) => file.fileName === 'robots.txt')?.source).toContain(
      'https://site.example/sitemap.xml',
    );
  });
});

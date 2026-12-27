// The active brand (honours BRAND_FILE) gets brand-independent checks only; literal expectations use the frozen
// reference fixture.
import { brand as activeBrand } from '#brand';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { shell } from '../../src/copy/en/shell.ts';
import { brand as rebrand } from '../../tests/fixtures/brands/rebrand.ts';
import { brand } from '../../tests/fixtures/brands/reference.ts';
import { mustParseColor, toHex } from './color.ts';
import { bootCopy, escapeHtml, textDirection, transformHtml, type HtmlBrandUrls } from './html.ts';

const hex = (color: string): string => toHex(mustParseColor(color));

const template = readFileSync(path.resolve(import.meta.dirname, '../../index.html'), 'utf8');
const urls: HtmlBrandUrls = {
  layers: '/assets/layers-abc123.css',
  preloadFonts: ['/assets/inter-latin-wght-normal-abc.woff2'],
  themeBoot: '/assets/theme-boot-abc123.js',
  icons: [
    { rel: 'icon', href: '/assets/icon-abc123.svg', type: 'image/svg+xml' },
    { rel: 'apple-touch-icon', href: '/brand/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
  ],
  manifest: '/manifest.webmanifest',
};
const html = transformHtml(template, brand, urls);
/** The markup without comments (the template's own comment talks about <title>, <script> and <style>). */
const markup = html.replace(/<!--[\s\S]*?-->/g, '');
const head = markup.slice(markup.indexOf('<head>'), markup.indexOf('</head>'));

describe('transformHtml', () => {
  it('sets <html lang dir>, the title and identity metas', () => {
    expect(html).toContain('<html lang="en-AU" dir="ltr">');
    expect(head).toContain(`<title>${brand.app.name}</title>`);
    expect(head).toContain(`<meta name="description" content="${brand.app.description.short}" />`);
    expect(head).toContain(`<meta name="application-name" content="${brand.app.name}" />`);
    expect(markup.match(/<title>/g)).toHaveLength(1);
  });

  it('emits two theme-color metas (light and dark media) from color.bg', () => {
    expect(head).toContain(
      `<meta name="theme-color" media="(prefers-color-scheme: light)" content="${hex(brand.color.bg.light)}" />`,
    );
    expect(head).toContain(
      `<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${hex(brand.color.bg.dark)}" />`,
    );
  });

  it('links icons, the manifest and the external theme-boot script', () => {
    expect(head).toContain('<link rel="icon" href="/assets/icon-abc123.svg" type="image/svg+xml" />');
    expect(head).toContain(
      '<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png" type="image/png" sizes="180x180" />',
    );
    expect(head).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(head).toContain('<script src="/assets/theme-boot-abc123.js"></script>');
  });

  it('never emits inline <script> or <style> (one CSP for web and Tauri)', () => {
    const scripts = markup.match(/<script\b[^>]*>/g) ?? [];
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) expect(script).toMatch(/\ssrc="[^"]+"/);
    expect(markup).not.toMatch(/<script\b[^>]*>[^<]+<\/script>/);
    expect(markup).not.toMatch(/<style\b/i);
    expect(markup).not.toMatch(/\sstyle=/i);
    expect(markup).not.toMatch(/\son[a-z]+=/i);
  });

  it('places theme-boot after <meta charset> and before every stylesheet and module script', () => {
    const built = transformHtml(
      '<!doctype html>\n<html>\n  <head>\n    <meta charset="utf-8" />\n    <script type="module" crossorigin src="/assets/index.js"></script>\n    <link rel="stylesheet" crossorigin href="/assets/index.css">\n  </head>\n  <body>\n    <div id="root"></div>\n  </body>\n</html>\n',
      brand,
      urls,
    );
    const boot = built.indexOf('<script src="/assets/theme-boot-abc123.js">');
    expect(built.indexOf('<meta charset')).toBeLessThan(boot);
    expect(boot).toBeLessThan(built.indexOf('<script type="module"'));
    // The layer-order stylesheet is the document's FIRST stylesheet; every other stylesheet follows theme-boot.
    const layers = built.indexOf('<link rel="stylesheet" href="/assets/layers-abc123.css"');
    expect(layers).toBeGreaterThan(built.indexOf('<meta charset'));
    expect(layers).toBeLessThan(boot);
    expect(boot).toBeLessThan(built.indexOf('<link rel="stylesheet" crossorigin'));
    // Vite's dev client is prepended before <meta charset>; the brand block still goes after the charset.
    const dev = transformHtml(
      '<html><head><script type="module" src="/@vite/client"></script><meta charset="utf-8"></head><body></body></html>',
      brand,
      urls,
    );
    expect(dev.indexOf('<meta charset')).toBeLessThan(dev.indexOf('<title>'));
  });

  it('adds <noscript> and the hidden boot-error block from the shell copy with {appName} filled in', () => {
    const copy = bootCopy(brand);
    expect(copy.noscript).toBe(shell.boot.noscript.replace('{appName}', brand.app.name));
    expect(copy.failed).toBe(shell.boot.failed.replace('{appName}', brand.app.name));
    expect(html).toContain(`<noscript>${copy.noscript}</noscript>`);
    expect(html).toContain(`<div id="app-boot-error" role="alert" hidden>${copy.failed}</div>`);
    expect(html.indexOf('<noscript>')).toBeLessThan(html.indexOf('<div id="root">'));
  });

  it('preloads the listed brand fonts right after the layer-order stylesheet (crossorigin, woff2)', () => {
    const built = transformHtml('<html><head><meta charset="utf-8"></head><body></body></html>', brand, urls);
    const preload =
      '<link rel="preload" as="font" type="font/woff2" crossorigin="" href="/assets/inter-latin-wght-normal-abc.woff2"';
    expect(built).toContain(preload);
    expect(built.indexOf(preload)).toBeGreaterThan(built.indexOf('layers-abc123.css'));
    expect(built.indexOf(preload)).toBeLessThan(built.indexOf('<script src='));
  });

  it('ignores markup mentioned inside comments', () => {
    expect(template).toMatch(/<!--[\s\S]*<html lang>[\s\S]*-->/);
    expect(html).toMatch(/<!--[\s\S]*<html lang>[\s\S]*-->/);
  });

  it('escapes brand text so it cannot inject markup', () => {
    const hostile = {
      ...brand,
      app: { ...brand.app, name: 'A&B <x>', description: { ...brand.app.description, short: '"quoted"' } },
    };
    const out = transformHtml(template, hostile, urls);
    expect(out).toContain('<title>A&amp;B &lt;x&gt;</title>');
    expect(out).toContain('content="&quot;quoted&quot;"');
    expect(out).not.toContain('<x>');
    expect(escapeHtml(`<'&">`)).toBe('&lt;&#39;&amp;&quot;&gt;');
  });

  it('follows the brand: locale, direction, title and colors change with a rebrand', () => {
    const out = transformHtml(template, rebrand, urls);
    expect(out).toMatch(/<html lang="en-GB" dir="ltr">/);
    expect(out).toContain(`<title>${rebrand.app.name}</title>`);
    expect(out).toContain(`content="${hex(rebrand.color.bg.dark)}"`);
    expect(out).not.toContain(brand.app.name);
    expect(textDirection('ar')).toBe('rtl');
    expect(textDirection('he-IL')).toBe('rtl');
    expect(textDirection('ur')).toBe('rtl');
    expect(textDirection('en-US')).toBe('ltr');
    expect(textDirection('ja')).toBe('ltr');
  });

  it('brands the real template with the active brand', () => {
    const out = transformHtml(template, activeBrand, urls);
    expect(out).toContain(
      `<html lang="${escapeHtml(activeBrand.app.locale)}" dir="${textDirection(activeBrand.app.locale)}">`,
    );
    expect(out).toContain(`<title>${escapeHtml(activeBrand.app.name)}</title>`);
    expect(out).toContain(
      `<div id="app-boot-error" role="alert" hidden>${escapeHtml(bootCopy(activeBrand).failed)}</div>`,
    );
  });

  it('rejects a template without <html>/<head>/<body>', () => {
    expect(() => transformHtml('<div></div>', brand, urls)).toThrow(/<html>, <head> and <body>/);
  });
});

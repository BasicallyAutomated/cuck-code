/**
 * index.html branding (pure string transform; the plugin supplies the final asset URLs).
 *
 * Emits: <html lang dir>, <title>, description, application-name, two theme-color metas (light/dark
 * media, from color.bg), icon links, the manifest link, the EXTERNAL theme-boot script (before any
 * stylesheet or module script), a <noscript> notice and the hidden #app-boot-error block. Never emits
 * inline <script> or <style>: one CSP serves web and Tauri. Boot copy comes from the shell's catalog
 * module directly (src/copy/index.ts pulls in the app-side `#brand` import, which Node cannot resolve here).
 */
import type { BrandConfig } from '../../brand/types.ts';
import { shell } from '../../src/copy/en/shell.ts';
import { mustParseColor, toHex } from './color.ts';
import { BOOT_ERROR_ID } from './tokens.ts';

export interface HtmlIconLink {
  readonly rel: 'icon' | 'apple-touch-icon';
  readonly href: string;
  readonly type?: string;
  readonly sizes?: string;
}

export interface HtmlBrandUrls {
  /** Stylesheet holding only the cascade-layer order statement; must be the first CSS the page loads. */
  readonly layers: string;
  /** Built font files worth preloading (the sans and display Latin subsets); empty in dev. */
  readonly preloadFonts: readonly string[];
  readonly themeBoot: string;
  readonly icons: readonly HtmlIconLink[];
  readonly manifest: string;
}

const RTL_SCRIPTS = new Set(['Adlm', 'Arab', 'Hebr', 'Mand', 'Nkoo', 'Rohg', 'Samr', 'Syrc', 'Thaa', 'Yezi']);

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Text direction of a BCP-47 locale (from its likely script, so 'ar', 'fa', 'he', 'ur' are rtl). */
export function textDirection(locale: string): 'ltr' | 'rtl' {
  try {
    const script = new Intl.Locale(locale).maximize().script;
    return script !== undefined && RTL_SCRIPTS.has(script) ? 'rtl' : 'ltr';
  } catch {
    return 'ltr';
  }
}

/** The boot copy with `{appName}` resolved (the only placeholder these strings use). */
export function bootCopy(brand: BrandConfig): { readonly noscript: string; readonly failed: string } {
  const fill = (template: string): string => template.replaceAll('{appName}', brand.app.name);
  return { noscript: fill(shell.boot.noscript), failed: fill(shell.boot.failed) };
}

function tag(name: string, attrs: Readonly<Record<string, string>>, selfClosing = true): string {
  const rendered = Object.entries(attrs)
    .map(([key, value]) => ` ${key}="${escapeHtml(value)}"`)
    .join('');
  return selfClosing ? `<${name}${rendered} />` : `<${name}${rendered}></${name}>`;
}

/** Head elements in document order (each on its own line, indented like the template). */
export function headTags(brand: BrandConfig, urls: HtmlBrandUrls): string[] {
  const name = brand.app.name;
  return [
    // First stylesheet of the document: fixes the @layer order before any other CSS is parsed.
    tag('link', { rel: 'stylesheet', href: urls.layers }),
    // The chat timeline waits for brand fonts before measuring rows: fetch the main face before CSS asks.
    ...urls.preloadFonts.map((href) =>
      tag('link', { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '', href }),
    ),
    `<title>${escapeHtml(name)}</title>`,
    tag('meta', { name: 'description', content: brand.app.description.short }),
    tag('meta', { name: 'application-name', content: name }),
    tag('meta', { name: 'apple-mobile-web-app-title', content: name }),
    tag('meta', {
      name: 'theme-color',
      media: '(prefers-color-scheme: light)',
      content: toHex(mustParseColor(brand.color.bg.light)),
    }),
    tag('meta', {
      name: 'theme-color',
      media: '(prefers-color-scheme: dark)',
      content: toHex(mustParseColor(brand.color.bg.dark)),
    }),
    ...urls.icons.map((icon) =>
      tag('link', {
        rel: icon.rel,
        href: icon.href,
        ...(icon.type === undefined ? {} : { type: icon.type }),
        ...(icon.sizes === undefined ? {} : { sizes: icon.sizes }),
      }),
    ),
    tag('link', { rel: 'manifest', href: urls.manifest }),
    // Classic + synchronous on purpose: it must run before first paint (no defer/async/module).
    tag('script', { src: urls.themeBoot }, false),
  ];
}

export function bodyTags(brand: BrandConfig): string[] {
  const copy = bootCopy(brand);
  return [
    `<noscript>${escapeHtml(copy.noscript)}</noscript>`,
    `<div id="${BOOT_ERROR_ID}" role="alert" hidden>${escapeHtml(copy.failed)}</div>`,
  ];
}

const HTML_OPEN_RE = /<html(?:\s[^>]*)?>/i;
const HEAD_OPEN_RE = /<head(?:\s[^>]*)?>/i;
const BODY_OPEN_RE = /<body(?:\s[^>]*)?>/i;
const CHARSET_RE = /<meta\s[^>]*charset[^>]*>/i;
/** First element the brand block must precede: stylesheets and scripts (theme-boot runs before CSS). */
const HEAD_ANCHOR_RE = /<(?:link|script|style)[\s>]|<\/head>/i;

function setAttribute(openTag: string, name: string, value: string): string {
  const attr = new RegExp(`\\s${name}\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+)`, 'i');
  const rendered = ` ${name}="${escapeHtml(value)}"`;
  return attr.test(openTag) ? openTag.replace(attr, () => rendered) : openTag.replace(/\s*\/?>$/, () => `${rendered}>`);
}

function insertAt(source: string, index: number, insertion: string): string {
  return `${source.slice(0, index)}${insertion}${source.slice(index)}`;
}

/** Same-length copy with comments blanked, so searches never match markup quoted inside `<!-- -->`. */
function maskComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ' '));
}

function find(html: string, pattern: RegExp, from = 0): { index: number; end: number } | null {
  const match = pattern.exec(maskComments(html).slice(from));
  return match ? { index: from + match.index, end: from + match.index + match[0].length } : null;
}

/** Indentation for new children: the previous element line's, one level deeper when that line opened the parent. */
function childIndent(before: string, parentOpen: RegExp): string {
  const lines = before.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = /^([ \t]*)(\S.*)$/.exec(lines[i] ?? '');
    if (match) return parentOpen.test(match[2] ?? '') ? `${match[1] ?? ''}  ` : (match[1] ?? '');
  }
  return '';
}

/** Inserts `lines` before position `at`, on their own lines when `at` starts an (indented) line. */
function insertLines(source: string, at: number, lines: readonly string[], parentOpen: RegExp): string {
  const before = source.slice(0, at);
  const lineStart = before.lastIndexOf('\n') + 1;
  if (lineStart === 0 || !/^[ \t]*$/.test(before.slice(lineStart))) return insertAt(source, at, lines.join(''));
  const indent = childIndent(before.slice(0, lineStart - 1), parentOpen);
  return insertAt(source, lineStart, lines.map((line) => `${indent}${line}\n`).join(''));
}

/** Applies every brand transform to an index.html string. Throws when the template lacks <html>/<head>/<body>. */
export function transformHtml(html: string, brand: BrandConfig, urls: HtmlBrandUrls): string {
  const htmlOpen = find(html, HTML_OPEN_RE);
  if (!htmlOpen || !find(html, HEAD_OPEN_RE) || !find(html, BODY_OPEN_RE)) {
    throw new Error('[brand] index.html must contain <html>, <head> and <body>');
  }
  const htmlTag = setAttribute(
    setAttribute(html.slice(htmlOpen.index, htmlOpen.end), 'lang', brand.app.locale),
    'dir',
    textDirection(brand.app.locale),
  );
  let out = `${html.slice(0, htmlOpen.index)}${htmlTag}${html.slice(htmlOpen.end)}`;

  // Insert after <meta charset> (it must stay within the first 1024 bytes, and Vite's dev client may be
  // prepended before it) and before the first stylesheet/script, so theme-boot runs before any CSS applies.
  const headOpen = find(out, HEAD_OPEN_RE);
  let from = headOpen?.end ?? 0;
  from = find(out, CHARSET_RE, from)?.end ?? from;
  const anchor = find(out, HEAD_ANCHOR_RE, from);
  out = insertLines(out, anchor?.index ?? from, headTags(brand, urls), /^<head[\s>]/i);

  const bodyOpen = find(out, BODY_OPEN_RE);
  if (bodyOpen) {
    const next = /^\s*/.exec(out.slice(bodyOpen.end))?.[0].length ?? 0;
    out = insertLines(out, bodyOpen.end + next, bodyTags(brand), /^<body[\s>]/i);
  }
  return out;
}

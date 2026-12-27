/**
 * What `pnpm build:email --check` (and every build) proves about each rendered email before anything is written:
 *  - placeholders: every `{{tag}}` is a declared variable (or a list field inside its section), sections balance,
 *    no unescaped `{{{…}}}` / `{{&…}}` tag, and the preview filled with the examples leaves no tag behind;
 *  - links and resources: hrefs are url variables or the brand homepage, the only image is the hosted logo, no
 *    script, stylesheet link, frame or CSS url(); url examples are https;
 *  - accessibility: `lang`, a `<title>`, exactly one `<h1>`, every table `role="presentation"`, every image an alt;
 *  - contrast: every text / background pair the blocks use reaches 4.5:1 in both schemes;
 *  - size: the HTML (and the filled preview) stays under Gmail's clipping limit.
 */
import { contrastRatio, mustParseColor } from '../../../tools/vite-plugin-brand/color.ts';
import type { RenderedEmail } from './render.ts';
import type { EmailTemplate } from './templates.ts';
import { EMAIL_CONTRAST_PAIRS, EMAIL_LIMITS, type EmailPalette } from './theme.ts';

const WCAG_AA = 4.5;

export type MustacheView = Readonly<Record<string, string | readonly Readonly<Record<string, string>>[]>>;

const escapeHtml = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

/**
 * The Mustache subset the templates use — `{{name}}` and `{{#list}}…{{/list}}` over arrays — enough for previews
 * and tests. A backend uses its own Mustache implementation.
 */
export function renderMustache(template: string, view: MustacheView, html: boolean): string {
  const withSections = template.replace(/\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (_, name: string, inner: string) => {
    const items = view[name];
    if (!Array.isArray(items)) return '';
    return (items as readonly Readonly<Record<string, string>>[])
      .map((item) => renderMustache(inner, { ...view, ...item }, html))
      .join('');
  });
  return withSections.replace(/\{\{(\w+)\}\}/g, (match, name: string) => {
    const value = view[name];
    if (typeof value !== 'string') return match;
    return html ? escapeHtml(value) : value;
  });
}

/** The template's examples as a Mustache view. */
export function exampleView(template: EmailTemplate): MustacheView {
  return Object.fromEntries(template.variables.map((entry) => [entry.name, entry.example]));
}

/** Every `{{…}}` tag is declared, sections balance and nest only list fields. */
function tagProblems(source: string, template: EmailTemplate, where: string): string[] {
  const problems: string[] = [];
  const scalars = new Set(template.variables.filter((entry) => entry.kind !== 'list').map((entry) => entry.name));
  const lists = new Map(
    template.variables
      .filter((entry) => entry.kind === 'list')
      .map((entry) => [entry.name, new Set((entry.fields ?? []).map((field) => field.name))]),
  );
  const open: string[] = [];
  for (const match of source.matchAll(/\{\{([{&#/^!]?)\s*([\w.]*)\s*\}?\}\}/g)) {
    const [, sigil = '', name = ''] = match;
    if (sigil === '{' || sigil === '&') problems.push(`${where}: unescaped tag {{${sigil}${name}}}`);
    else if (sigil === '#') {
      if (!lists.has(name)) problems.push(`${where}: section {{#${name}}} is not a list variable`);
      open.push(name);
    } else if (sigil === '/') {
      if (open.pop() !== name) problems.push(`${where}: unbalanced section {{/${name}}}`);
    } else if (sigil !== '') problems.push(`${where}: unsupported tag {{${sigil}${name}}}`);
    else {
      const section = open.at(-1);
      const known = section === undefined ? scalars.has(name) : (lists.get(section)?.has(name) ?? false);
      if (!known) problems.push(`${where}: {{${name}}} is not declared${section ? ` in {{#${section}}}` : ''}`);
    }
  }
  if (open.length > 0) problems.push(`${where}: unclosed section {{#${open.join(', ')}}}`);
  return problems;
}

export function contrastProblems(palette: EmailPalette): string[] {
  const problems: string[] = [];
  for (const scheme of ['light', 'dark'] as const) {
    for (const [text, background] of EMAIL_CONTRAST_PAIRS) {
      const ratio = contrastRatio(mustParseColor(palette[scheme][text]), mustParseColor(palette[scheme][background]));
      if (ratio < WCAG_AA)
        problems.push(
          `contrast ${scheme}: ${text} on ${background} is ${ratio.toFixed(2)}:1, below ${String(WCAG_AA)}:1 (fix the brand colors)`,
        );
    }
  }
  return problems;
}

export interface CheckOptions {
  readonly homepage: string;
  readonly logoUrl?: string;
}

export function emailProblems(email: RenderedEmail, template: EmailTemplate, options: CheckOptions): string[] {
  const { html, text, subject } = email;
  const id = template.id;
  const problems: string[] = [
    ...tagProblems(html, template, `${id}.html`),
    ...tagProblems(text, template, `${id}.txt`),
    ...tagProblems(subject, template, `${id} subject`),
  ];
  const bytes = (value: string) => Buffer.byteLength(value, 'utf8');
  const view = exampleView(template);
  const preview = renderMustache(html, view, true);
  for (const [where, filled] of [
    ['html', preview],
    ['text', renderMustache(text, view, false)],
    ['subject', renderMustache(subject, view, false)],
  ] as const) {
    if (filled.includes('{{')) problems.push(`${id} ${where}: a tag is left after filling the examples`);
  }
  for (const [where, size] of [
    ['html', bytes(html)],
    ['preview', bytes(preview)],
  ] as const) {
    if (size >= EMAIL_LIMITS.clipBytes)
      problems.push(`${id} ${where}: ${String(size)} bytes, Gmail clips at ${String(EMAIL_LIMITS.clipBytes)}`);
  }
  if (!/^<!doctype html>\n<html lang="[^"]+"/.test(html)) problems.push(`${id}: <html> needs a lang`);
  if (!/<title>[^<]+<\/title>/.test(html)) problems.push(`${id}: missing <title>`);
  if ((html.match(/<h1[\s>]/g) ?? []).length !== 1) problems.push(`${id}: needs exactly one <h1>`);
  for (const tag of html.match(/<table\b[^>]*>/g) ?? []) {
    if (!tag.includes('role="presentation"')) problems.push(`${id}: a layout table lacks role="presentation"`);
  }
  for (const tag of html.match(/<img\b[^>]*>/g) ?? []) {
    if (!/\balt="[^"]+"/.test(tag)) problems.push(`${id}: an image lacks alt text`);
    const src = /\bsrc="([^"]*)"/.exec(tag)?.[1];
    if (src !== options.logoUrl) problems.push(`${id}: external image ${String(src)} (only the logo URL is allowed)`);
  }
  if (/<script\b|<link\b|<iframe\b|<object\b|url\(|@import/i.test(html))
    problems.push(`${id}: scripts, links, frames and CSS url() are not allowed`);
  const urls = new Set(template.variables.filter((entry) => entry.kind === 'url').map((entry) => `{{${entry.name}}}`));
  for (const match of html.matchAll(/\bhref="([^"]*)"/g)) {
    const href = match[1] ?? '';
    if (!urls.has(href) && href !== options.homepage.replaceAll('&', '&amp;'))
      problems.push(`${id}: link target ${href} is neither a url variable nor the homepage`);
  }
  for (const entry of template.variables) {
    if (entry.kind === 'url' && (typeof entry.example !== 'string' || !entry.example.startsWith('https://')))
      problems.push(`${id}: url variable '${entry.name}' needs an https example`);
  }
  return problems;
}

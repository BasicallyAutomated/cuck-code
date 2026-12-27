/**
 * Renders a transactional email (./templates.ts) into Mustache templates the backend fills: table-based HTML with
 * inline styles (Gmail, Outlook, Apple Mail) and a plain-text version.
 *
 *  - Frame: the brand's wordmark (or a hosted logo), a card holding the template's blocks, the footer blocks under
 *    it. Every visual value comes from the theme (./theme.ts, derived from the brand), every string from the email
 *    copy (src/copy/en/email.ts); blocks render through the registry (./blocks.ts).
 *  - Dark mode: a `prefers-color-scheme: dark` block (and Outlook.com's `[data-ogsc]`) retargets the role classes
 *    to the dark palette; a client that drops it keeps the light scheme, complete on its own.
 *  - Placeholders: copy is HTML-escaped; `{appName}`, `{publisher}`, `{homepage}` are filled now; every other
 *    `{name}` must be a variable the template declares and becomes `{{name}}` (Mustache escapes it on output). An
 *    unknown placeholder, an undeclared variable or a declared one never shown is an error.
 */
import type { BrandConfig } from '../../../brand/types.ts';
import { renderBlock, roleClass, css, textStyle, type BlockContext, type CopyRef } from './blocks.ts';
import { EMAIL_FOOTER, type EmailTemplate } from './templates.ts';
import { EMAIL_LIMITS, EMAIL_ROLES, emailTheme, type EmailPalette } from './theme.ts';

/** The email copy module's shape (src/copy/en/email.ts): blocks of strings. */
export type EmailCopy = Readonly<Record<string, Readonly<Record<string, string>>>>;

export interface RenderOptions {
  readonly brand: BrandConfig;
  readonly copy: EmailCopy;
  /** An absolute https URL of a hosted logo image; without it the header is the app name as a wordmark. */
  readonly logoUrl?: string;
}

export interface RenderedEmail {
  readonly id: string;
  readonly subject: string;
  readonly preheader: string;
  readonly html: string;
  readonly text: string;
}

export class EmailError extends Error {}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** The dark scheme: every role class retargeted (colour, background, border). */
function darkStyles(palette: EmailPalette): string {
  const rules = (prefix: string): string =>
    EMAIL_ROLES.map((role) => {
      const value = `${palette.dark[role]} !important`;
      return (
        `${prefix}.${roleClass.color(role)}{color:${value}}` +
        `${prefix}.${roleClass.background(role)}{background-color:${value}}` +
        `${prefix}.${roleClass.border(role)}{border-color:${value}}`
      );
    }).join('');
  return `@media (prefers-color-scheme:dark){${rules('')}}${rules('[data-ogsc] ')}`;
}

/** Invisible preview text shown after the subject in inbox lists, padded so the body never leaks into it. */
function preheaderHtml(text: string): string {
  return `<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all" aria-hidden="true">${text}${'&#847;&zwnj;&nbsp;'.repeat(40)}</div>`;
}

export function renderEmail(template: EmailTemplate, options: RenderOptions): RenderedEmail {
  const { brand, copy } = options;
  const theme = emailTheme(brand);
  const light = theme.palette.light;
  const build: Readonly<Record<string, string>> = {
    appName: brand.app.name,
    publisher: brand.app.publisher,
    homepage: brand.app.homepage,
  };
  const declared = new Map(template.variables.map((entry) => [entry.name, entry]));
  const used = new Set<string>();
  const fail = (message: string): never => {
    throw new EmailError(`${template.id}: ${message}`);
  };

  const copyAt = (ref: CopyRef): string => {
    const [block, key] = ref.includes('.') ? (ref.split('.', 2) as [string, string]) : [template.copy, ref];
    return copy[block]?.[key] ?? fail(`no copy at email.${block}.${key}`);
  };

  const fill = (text: string, html: boolean, where: string, fields?: ReadonlySet<string>): string => {
    const literal = html ? escapeHtml : (value: string) => value;
    let out = '';
    let last = 0;
    for (const match of text.matchAll(/\{(\w+)\}/g)) {
      out += literal(text.slice(last, match.index));
      const name = match[1] ?? '';
      const built = build[name];
      if (built !== undefined) out += literal(built);
      else if (fields?.has(name) === true) out += `{{${name}}}`;
      else {
        const entry = declared.get(name);
        if (entry === undefined || entry.kind === 'list')
          fail(`${where} uses {${name}}, which is not a variable of this email`);
        used.add(name);
        out += `{{${name}}}`;
      }
      last = match.index + match[0].length;
    }
    return out + literal(text.slice(last));
  };

  const ctx: BlockContext = {
    theme,
    copy: copyAt,
    fill,
    variable: (name, kind) => {
      const entry = declared.get(name) ?? fail(`a block names '${name}', which is not declared`);
      if (entry.kind !== kind) fail(`'${name}' is a ${entry.kind} variable, the block needs ${kind}`);
      used.add(name);
      return `{{${name}}}`;
    },
    list: (name) => {
      const entry = declared.get(name) ?? fail(`a block names '${name}', which is not declared`);
      if (entry.kind !== 'list' || entry.fields === undefined) fail(`'${name}' is not a list`);
      used.add(name);
      return new Set((entry.fields ?? []).map((field) => field.name));
    },
    escape: escapeHtml,
    homepage: brand.app.homepage,
  };
  const render = (blocks: readonly Parameters<typeof renderBlock>[0][]) =>
    blocks.map((block) => {
      try {
        return renderBlock(block, ctx);
      } catch (error) {
        if (error instanceof EmailError) throw error;
        return fail(error instanceof Error ? error.message : String(error));
      }
    });

  const subject = fill(copyAt('subject'), false, 'subject');
  const preheader = fill(copyAt('preheader'), false, 'preheader');
  const body = render(template.blocks);
  const footer = render(template.footer ?? EMAIL_FOOTER);
  for (const entry of template.variables) if (!used.has(entry.name)) fail(`variable '${entry.name}' is never shown`);

  const appName = escapeHtml(brand.app.name);
  const logo =
    options.logoUrl === undefined
      ? `<span class="${roleClass.color('accent')}" style="${textStyle(theme, 'wordmark')}">${appName}</span>`
      : `<img src="${escapeHtml(options.logoUrl)}" alt="${appName}" height="${theme.logoHeight.replace('px', '')}" style="${css({ display: 'block', height: theme.logoHeight, width: 'auto', border: '0' })}">`;
  const table = (attrs: string, inner: string) =>
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"${attrs}>${inner}</table>`;
  const html =
    `<!doctype html>\n<html lang="${escapeHtml(brand.app.locale)}" dir="ltr"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting">` +
    `<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">` +
    `<title>${escapeHtml(subject)}</title>` +
    `<style>body{margin:0;padding:0;-webkit-text-size-adjust:100%}` +
    `@media screen and (max-width:${String(EMAIL_LIMITS.narrowViewportPx)}px){.e-pad{padding:${theme.space.lg} ${theme.space.md} !important}}` +
    `${darkStyles(theme.palette)}</style></head>` +
    `<body class="${roleClass.background('bg')}" style="${css({ margin: '0', padding: '0', 'background-color': light.bg })}">` +
    preheaderHtml(escapeHtml(preheader)) +
    table(
      ` class="${roleClass.background('bg')}" style="${css({ 'background-color': light.bg })}"`,
      `<tr><td align="center" style="${css({ padding: `${theme.space.xl} ${theme.space.sm}` })}">` +
        table(
          ` style="${css({ 'max-width': `${String(EMAIL_LIMITS.maxWidthPx)}px` })}"`,
          `<tr><td style="${css({ padding: `0 ${theme.space.xs} ${theme.space.lg}` })}">${logo}</td></tr>` +
            `<tr><td class="${roleClass.background('surface')} ${roleClass.border('border')} e-pad" style="${css({ 'background-color': light.surface, border: `${EMAIL_LIMITS.hairline} solid ${light.border}`, 'border-radius': theme.radius.panel, padding: theme.space.xl })}">` +
            body.map((block) => block.html).join('') +
            `</td></tr>` +
            `<tr><td style="${css({ padding: `${theme.space.lg} ${theme.space.xs} 0` })}">${footer.map((block) => block.html).join('')}</td></tr>`,
        ) +
        `</td></tr>`,
    ) +
    `</body></html>\n`;

  const text = [brand.app.name, '', ...[...body, ...footer].flatMap((block) => (block.text ? [block.text, ''] : []))]
    .join('\n')
    .trimEnd()
    .concat('\n');
  return { id: template.id, subject, preheader, html, text };
}

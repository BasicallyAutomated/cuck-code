/**
 * The email blocks: the small set of typed pieces every transactional email is built from (heading, paragraph,
 * code, button, link, divider, facts, items, footer). Templates (./templates.ts) list blocks declaratively; each
 * kind's renderer is one entry of EMAIL_BLOCKS and returns its HTML and its plain-text form.
 *
 * Renderers take every visual value from the theme (./theme.ts, derived from the brand) and every string from the
 * copy (through `ctx.copy` / `ctx.fill`): they hold no style values or text of their own. Colours are inlined for
 * the light scheme and tagged with a role class (`e-c-<role>`, `e-b-<role>`, `e-r-<role>`) the dark-mode block
 * retargets (./render.ts).
 *
 * Add a block kind: its type in EmailBlock, its renderer in EMAIL_BLOCKS (the compiler requires both), a use in a
 * template, then `pnpm build:email --check`.
 */
import type { EmailRole, EmailTheme, TextStyleName } from './theme.ts';
import { EMAIL_LIMITS } from './theme.ts';

/** A copy key in the template's own copy block (`intro`) or a shared one (`common.ignore`). */
export type CopyRef = string;

export type EmailBlock =
  /** The email's title (one per email). */
  | { readonly kind: 'heading'; readonly copy: CopyRef }
  | { readonly kind: 'paragraph'; readonly copy: CopyRef; readonly tone?: 'body' | 'muted' | 'small' }
  /** A one-time code, large and monospaced (verify, reset). */
  | { readonly kind: 'code'; readonly variable: string; readonly label: CopyRef }
  /** The call to action: a bulletproof button, plus the raw link under it for clients that block buttons. */
  | { readonly kind: 'button'; readonly copy: CopyRef; readonly variable: string; readonly fallback: CopyRef }
  /** A secondary text link (settings, unsubscribe). */
  | { readonly kind: 'link'; readonly copy: CopyRef; readonly variable: string }
  | { readonly kind: 'divider' }
  /** Label / value rows (a receipt's number, date, method; `strong` for a total). */
  | {
      readonly kind: 'facts';
      readonly rows: readonly { readonly copy: CopyRef; readonly variable: string; readonly strong?: boolean }[];
    }
  /** One row per item of a list variable (a Mustache section): a title, an optional detail line and amount. */
  | {
      readonly kind: 'items';
      readonly variable: string;
      /** Copy with the item's fields as placeholders, or one of the item's fields. */
      readonly title: { readonly copy: CopyRef } | { readonly field: string };
      /** A second, muted line (an item field). */
      readonly detail?: string;
      /** A right-aligned amount (an item field). */
      readonly amount?: string;
    }
  /** Small print under the card (why this email, who sent it). */
  | { readonly kind: 'footer'; readonly lines: readonly CopyRef[]; readonly homepage?: boolean };

export type EmailBlockKind = EmailBlock['kind'];

export interface BlockOutput {
  readonly html: string;
  readonly text: string;
}

/** What a block renderer gets from the renderer (./render.ts). */
export interface BlockContext {
  readonly theme: EmailTheme;
  /** The raw copy string at a ref. */
  copy(ref: CopyRef): string;
  /** A copy string with placeholders resolved (`html`: escaped for HTML), checked against the variables in scope. */
  fill(text: string, html: boolean, where: string, fields?: ReadonlySet<string>): string;
  /** `{{name}}` for a declared variable of `kind` (marks it used); throws for an undeclared one. */
  variable(name: string, kind: 'text' | 'url'): string;
  /** A list variable's field names (marks the list used). */
  list(name: string): ReadonlySet<string>;
  escape(text: string): string;
  /** The brand's homepage (footer). */
  readonly homepage: string;
}

// ── style helpers (theme values only) ──────────────────────────────────────────────────────────────

export function css(styles: Readonly<Record<string, string | undefined>>): string {
  return Object.entries(styles)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([key, value]) => `${key}:${value}`)
    .join(';');
}

/** Role classes the dark-mode block retargets: colour, background, border. */
export const roleClass = {
  color: (role: EmailRole) => `e-c-${role}`,
  background: (role: EmailRole) => `e-b-${role}`,
  border: (role: EmailRole) => `e-r-${role}`,
} as const;

/** The inline style of a text style (light colours) plus extra properties. */
export function textStyle(
  theme: EmailTheme,
  name: TextStyleName,
  extra: Readonly<Record<string, string | undefined>> = {},
): string {
  const style = theme.text[name];
  return css({
    margin: '0',
    color: theme.palette.light[style.role],
    'font-family': style.font,
    'font-size': style.size,
    'line-height': style.line,
    'font-weight': style.weight,
    'letter-spacing': style.letterSpacing,
    ...extra,
  });
}

function text(theme: EmailTheme, tag: 'p' | 'h1' | 'span', name: TextStyleName, inner: string, extra = {}): string {
  return `<${tag} class="${roleClass.color(theme.text[name].role)}" style="${textStyle(theme, name, extra)}">${inner}</${tag}>`;
}

const rule = (theme: EmailTheme): string => `${EMAIL_LIMITS.hairline} solid ${theme.palette.light.border}`;

const table = (inner: string, margin: string, full = true): string =>
  `<table role="presentation"${full ? ' width="100%"' : ''} cellpadding="0" cellspacing="0" border="0" style="margin:${margin}">${inner}</table>`;

// ── the registry ───────────────────────────────────────────────────────────────────────────────────

type Renderers = {
  readonly [K in EmailBlockKind]: (block: Extract<EmailBlock, { kind: K }>, ctx: BlockContext) => BlockOutput;
};

export const EMAIL_BLOCKS: Renderers = {
  heading: (block, ctx) => {
    const source = ctx.copy(block.copy);
    return {
      html: text(ctx.theme, 'h1', 'heading', ctx.fill(source, true, block.copy), {
        margin: `0 0 ${ctx.theme.space.md}`,
      }),
      text: ctx.fill(source, false, block.copy),
    };
  },

  paragraph: (block, ctx) => {
    const source = ctx.copy(block.copy);
    return {
      html: text(ctx.theme, 'p', block.tone ?? 'body', ctx.fill(source, true, block.copy), {
        margin: `0 0 ${ctx.theme.space.md}`,
      }),
      text: ctx.fill(source, false, block.copy),
    };
  },

  code: (block, ctx) => {
    const { theme } = ctx;
    const value = ctx.variable(block.variable, 'text');
    const label = ctx.copy(block.label);
    const cell = textStyle(theme, 'code', {
      'background-color': theme.palette.light.codeBg,
      'border-radius': theme.radius.control,
      padding: `${theme.space.sm} ${theme.space.lg}`,
    });
    return {
      html: table(
        `<tr><td class="${roleClass.color('codeFg')} ${roleClass.background('codeBg')}" style="${cell}" aria-label="${ctx.escape(label)}">${value}</td></tr>`,
        `0 0 ${theme.space.md}`,
        false,
      ),
      text: `${label}: ${value}`,
    };
  },

  button: (block, ctx) => {
    const { theme } = ctx;
    const href = ctx.variable(block.variable, 'url');
    const label = ctx.copy(block.copy);
    const link = textStyle(theme, 'button', {
      display: 'inline-block',
      padding: `${theme.space.sm} ${theme.space.lg}`,
      'text-decoration': 'none',
      'border-radius': theme.radius.control,
    });
    const button = table(
      `<tr><td class="${roleClass.background('accent')}" style="${css({ 'background-color': theme.palette.light.accent, 'border-radius': theme.radius.control })}">` +
        `<a href="${href}" class="${roleClass.color('accentFg')}" style="${link}">${ctx.fill(label, true, block.copy)}</a></td></tr>`,
      `${theme.space.xs} 0 ${theme.space.lg}`,
      false,
    );
    const fallback = text(
      theme,
      'p',
      'small',
      `${ctx.escape(ctx.copy(block.fallback))}<br><a href="${href}" class="${roleClass.color('accent')}" style="${css({ color: theme.palette.light.accent, 'word-break': 'break-all' })}">${href}</a>`,
      { margin: `0 0 ${theme.space.md}` },
    );
    return { html: button + fallback, text: `${ctx.fill(label, false, block.copy)}: ${href}` };
  },

  link: (block, ctx) => {
    const { theme } = ctx;
    const href = ctx.variable(block.variable, 'url');
    const label = ctx.copy(block.copy);
    const anchor = `<a href="${href}" class="${roleClass.color('accent')}" style="${css({ color: theme.palette.light.accent })}">${ctx.fill(label, true, block.copy)}</a>`;
    return {
      html: text(theme, 'p', 'small', anchor, { margin: `0 0 ${theme.space.md}` }),
      text: `${ctx.fill(label, false, block.copy)}: ${href}`,
    };
  },

  divider: (_block, ctx) => ({
    html: `<hr class="${roleClass.border('border')}" style="${css({ border: '0', 'border-top': rule(ctx.theme), margin: `${ctx.theme.space.lg} 0` })}">`,
    text: '',
  }),

  facts: (block, ctx) => {
    const { theme } = ctx;
    const rows = block.rows.map((row) => ({
      label: ctx.copy(row.copy),
      value: ctx.variable(row.variable, 'text'),
      strong: row.strong === true,
    }));
    const cell = (name: TextStyleName, align: string) =>
      textStyle(theme, name, { padding: `${theme.space.xs} 0`, 'border-top': rule(theme), 'text-align': align });
    const html = table(
      rows
        .map((row) => {
          const label = row.strong ? 'strong' : 'muted';
          const value = row.strong ? 'strong' : 'body';
          return (
            `<tr><td class="${roleClass.color(theme.text[label].role)} ${roleClass.border('border')}" style="${cell(label, 'left')}">${ctx.escape(row.label)}</td>` +
            `<td class="${roleClass.color(theme.text[value].role)} ${roleClass.border('border')}" style="${cell(value, 'right')}">${row.value}</td></tr>`
          );
        })
        .join(''),
      `0 0 ${theme.space.md}`,
    );
    return { html, text: rows.map((row) => `${row.label}: ${row.value}`).join('\n') };
  },

  items: (block, ctx) => {
    const { theme } = ctx;
    const fields = ctx.list(block.variable);
    const used = new Set<string>();
    const field = (name: string): string => {
      if (!fields.has(name)) throw new Error(`'${name}' is not a field of '${block.variable}'`);
      used.add(name);
      return `{{${name}}}`;
    };
    const titleOf = (html: boolean): string => {
      if ('field' in block.title) return field(block.title.field);
      const source = ctx.copy(block.title.copy);
      for (const match of source.matchAll(/\{(\w+)\}/g)) if (fields.has(match[1] ?? '')) used.add(match[1] ?? '');
      return ctx.fill(source, html, block.title.copy, fields);
    };
    const title = titleOf(true);
    const detail = block.detail === undefined ? undefined : field(block.detail);
    const amount = block.amount === undefined ? undefined : field(block.amount);
    for (const name of fields) {
      if (!used.has(name)) throw new Error(`field '${name}' of '${block.variable}' is never shown`);
    }
    const edge = { padding: `${theme.space.sm} 0`, 'border-top': rule(theme) };
    const row =
      `<tr><td class="${roleClass.border('border')}" style="${css(edge)}">` +
      text(theme, 'p', 'strong', title) +
      (detail === undefined ? '' : text(theme, 'p', 'muted', detail)) +
      `</td>` +
      (amount === undefined
        ? ''
        : `<td class="${roleClass.color('fg')} ${roleClass.border('border')}" style="${textStyle(theme, 'body', { ...edge, 'text-align': 'right', 'vertical-align': 'top' })}">${amount}</td>`) +
      `</tr>`;
    const section = (inner: string) => `{{#${block.variable}}}${inner}{{/${block.variable}}}`;
    const line = `- ${titleOf(false)}${amount === undefined ? '' : ` ${amount}`}${detail === undefined ? '' : `\n  ${detail}`}`;
    return { html: table(section(row), `0 0 ${theme.space.md}`), text: section(`\n${line}\n`) };
  },

  footer: (block, ctx) => {
    const { theme } = ctx;
    const lines = block.lines.map((ref) => ({
      html: ctx.fill(ctx.copy(ref), true, ref),
      text: ctx.fill(ctx.copy(ref), false, ref),
    }));
    if (block.homepage === true) {
      const shown = ctx.homepage.replace(/^https?:\/\//, '');
      lines.push({
        html: `<a href="${ctx.escape(ctx.homepage)}" class="${roleClass.color('fgSubtle')}" style="${css({ color: theme.palette.light.fgSubtle })}">${ctx.escape(shown)}</a>`,
        text: ctx.homepage,
      });
    }
    return {
      html: lines.map((line) => text(theme, 'p', 'small', line.html, { margin: `0 0 ${theme.space.xs}` })).join(''),
      text: ['--', ...lines.map((line) => line.text)].join('\n'),
    };
  },
};

/** Renders one block through the registry. */
export function renderBlock(block: EmailBlock, ctx: BlockContext): BlockOutput {
  const render = EMAIL_BLOCKS[block.kind] as (block: EmailBlock, ctx: BlockContext) => BlockOutput;
  return render(block, ctx);
}

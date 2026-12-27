/**
 * The site's templating: an auto-escaping `html` tagged template. Every interpolated value is escaped as text
 * unless it is already `SafeHtml` (another template's result, or markup the build produced itself: markdown
 * serialized by src/workers/markdown/html.ts, brand SVGs that passed the brand's SVG check). Arrays are joined,
 * `null`/`undefined`/`false` render nothing. There is no other way to put markup into a page.
 */
import { escapeAttribute } from '../../src/workers/markdown/html.ts';

const SAFE = Symbol('SafeHtml');

export interface SafeHtml {
  readonly [SAFE]: true;
  readonly value: string;
}

export type HtmlValue = SafeHtml | string | number | boolean | null | undefined | readonly HtmlValue[];

const safe = (value: string): SafeHtml => ({ [SAFE]: true, value });

export function isSafeHtml(value: unknown): value is SafeHtml {
  return typeof value === 'object' && value !== null && SAFE in value;
}

/** Text is escaped for both text and double-quoted attribute positions. */
function render(value: HtmlValue): string {
  if (value === null || value === undefined || value === false) return '';
  if (Array.isArray(value)) return (value as readonly HtmlValue[]).map(render).join('');
  if (isSafeHtml(value)) return value.value;
  if (typeof value === 'string') return escapeAttribute(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/** `html\`<p>${text}</p>\``: the literal parts are markup, every value is escaped. */
export function html(strings: TemplateStringsArray, ...values: readonly HtmlValue[]): SafeHtml {
  let out = strings[0] ?? '';
  values.forEach((value, index) => {
    out += render(value) + (strings[index + 1] ?? '');
  });
  return safe(out);
}

/**
 * Markup the build itself produced and already made safe (serialized sanitized hast, a checked brand SVG). Never
 * pass it text from a config or a document.
 */
export function trusted(markup: string): SafeHtml {
  return safe(markup);
}

/** Optional attribute: ` name="value"` when the value is set, nothing otherwise. */
export function attr(name: string, value: string | number | null | undefined | false): SafeHtml {
  if (value === null || value === undefined || value === false) return safe('');
  return safe(` ${name}="${escapeAttribute(String(value))}"`);
}

/** The final string of a template. */
export function toString(value: SafeHtml): string {
  return value.value;
}

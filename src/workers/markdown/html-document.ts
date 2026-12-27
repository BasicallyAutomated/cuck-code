/**
 * A standalone HTML file from rendered markdown (a document's HTML export, capability `export.documents`): the
 * pipeline's sanitized hast, adjusted for a file that is opened on its own, serialized by ./html.ts and wrapped in
 * a document with the title and the stylesheet the caller built from the brand tokens (src/app/export).
 *
 * Adjustments (the app renders these through its own components; a file has only HTML):
 *  - a fenced block's highlighted spans go into a `<code>` inside its `<pre>`;
 *  - a task-list checkbox becomes a real, disabled `<input type="checkbox">`.
 */
import type { Element, Root } from 'hast';
import { escapeAttribute, escapeText, hastToHtml } from './html.ts';

/** What the file's `<head>` needs (the main thread knows the locale, the title and the brand's tokens). */
export interface HtmlDocumentOptions {
  readonly title: string;
  /** BCP 47 language tag of the text around the content (the app's locale). */
  readonly lang: string;
  readonly dir: 'ltr' | 'rtl';
  /** CSS for the file, built from the brand's tokens. Never closes the `<style>` element. */
  readonly stylesheet: string;
}

function adjust(root: Root): void {
  const stack: (Root | Element)[] = [root];
  while (stack.length > 0) {
    const parent = stack.pop();
    if (!parent) break;
    for (const child of parent.children) {
      if (child.type !== 'element') continue;
      if (child.tagName === 'pre') {
        const code: Element = {
          type: 'element',
          tagName: 'code',
          properties: {},
          children: child.children,
        };
        child.children = [code];
        continue;
      }
      if (child.tagName === 'input') {
        child.properties = { type: 'checkbox', checked: child.properties.checked === true, disabled: true };
        continue;
      }
      stack.push(child);
    }
  }
}

/** `</style` can never appear inside the stylesheet (it would end the element early). */
const safeStylesheet = (css: string): string => css.replaceAll(/<\/(style)/gi, '<\\/$1');

/** The whole file: doctype, head (charset, viewport, title, style) and the content under an `<h1>` of the title. */
export function htmlDocument(content: Root, options: HtmlDocumentOptions): string {
  adjust(content);
  const title = escapeText(options.title);
  const heading = options.title.trim() === '' ? '' : `<h1>${title}</h1>\n`;
  return [
    '<!doctype html>',
    `<html lang="${escapeAttribute(options.lang)}" dir="${options.dir}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${title}</title>`,
    `<style>\n${safeStylesheet(options.stylesheet)}\n</style>`,
    '</head>',
    '<body>',
    '<main>',
    `${heading}${hastToHtml(content)}`,
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/**
 * The rich-text editor's two built-in output formats (`RichTextFormat`):
 *  - markdown (GFM): parsed by the caller's `parse` (the app passes its markdown worker: parsing never runs on the
 *    main thread), serialised by ./markdown.ts; plain text pasted that reads as markdown becomes rich content;
 *  - sanitized HTML: the editor's schema parses it (only enabled nodes and marks, safe URLs), ./html.ts writes it.
 * Neither names its serialiser here: the editor's lazy chunk brings them (`serializerOf`), so they never sit in a
 * page's own chunk as well.
 */
import { t } from '../../adapters/strings.ts';
import type { RichTextDocJson } from '../../lib/rich-text.ts';
import type { RichTextFormat } from '../../types.ts';
import type { MarkdownSerializeOptions } from './markdown.ts';

/** Plain text that is probably markdown: a block marker at a line start, or inline syntax with its closer. */
const LOOKS_LIKE_MARKDOWN =
  /(?:^|\n)(?:#{1,6}\s|[-*+]\s|\d{1,9}[.)]\s|>\s?|```|~~~|\|.*\|\s*$)|\*\*[^*\n]+\*\*|__[^_\n]+__|\[[^\]\n]+\]\([^)\s]+\)|`[^`\n]+`|~~[^~\n]+~~/m;

/** True when pasted plain text reads as markdown (and so is worth parsing rather than inserting as text). */
export const looksLikeMarkdown = (text: string): boolean => LOOKS_LIKE_MARKDOWN.test(text);

/**
 * Markdown (GFM, with `$…$` / `$$…$$` math). `parse` turns markdown into the editor's document (the app's markdown
 * worker: `markdown.toEditorDoc`); `options` add serialisers for custom marks and nodes.
 */
export function createMarkdownFormat(
  parse: (markdown: string) => Promise<RichTextDocJson>,
  options: MarkdownSerializeOptions = {},
): RichTextFormat {
  return {
    id: 'markdown',
    parse: async (value) => ({ kind: 'doc', doc: await parse(value) }),
    markdownOptions: options,
    parsePastedText: (text) => (looksLikeMarkdown(text) ? parse(text) : null),
    sourceLabel: t('ui.richText.format.markdown'),
  };
}

/** Sanitized HTML (for Mail and other HTML surfaces): parsed by the editor's schema, written by an allowlist. */
export function createHtmlFormat(): RichTextFormat {
  return {
    id: 'html',
    parse: (value) => Promise.resolve({ kind: 'html', html: value }),
    sourceLabel: t('ui.richText.format.html'),
  };
}

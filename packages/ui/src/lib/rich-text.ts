/**
 * The rich-text document model: the JSON the rich-text editor (packages/ui/src/RichText, on Tiptap / ProseMirror) loads and
 * holds, shared with the markdown worker that builds it from markdown (src/workers/markdown/editor-doc.ts).
 * Environment-neutral and dependency-free: plain data, so it crosses postMessage and needs no editor to read.
 *
 * The names are Tiptap's own node and mark names (its open-source extensions use them), plus the template's few:
 *  - `math` (inline TeX, a mark like inline code) and `mathBlock` (display TeX, a block like a code block);
 *  - `rawBlock` / `rawInline`: markdown the editor has no node for (raw HTML, footnotes, reference links and their
 *    definitions), kept as its exact source so a round trip never loses it. They show as a chip in the editor and
 *    are edited in the Markdown source view.
 *
 * The output formats (markdown, sanitized HTML) are serialisers over this JSON in packages/ui/src/RichText/format/.
 */

/** Marks: inline formatting a run of text carries. */
export const RICH_TEXT_MARKS = ['bold', 'italic', 'strike', 'code', 'link', 'math'] as const;
export type RichTextMarkName = (typeof RICH_TEXT_MARKS)[number];

/** Block kinds (and the inline image) a template user may switch on or off; paragraphs and text are always on. */
export const RICH_TEXT_BLOCKS = [
  'heading',
  'bulletList',
  'orderedList',
  'taskList',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'table',
  'image',
  'mathBlock',
] as const;
export type RichTextBlockName = (typeof RICH_TEXT_BLOCKS)[number];

/** Every node type name the document may hold. */
export const RICH_TEXT_NODE = {
  doc: 'doc',
  paragraph: 'paragraph',
  text: 'text',
  heading: 'heading',
  bulletList: 'bulletList',
  orderedList: 'orderedList',
  listItem: 'listItem',
  taskList: 'taskList',
  taskItem: 'taskItem',
  blockquote: 'blockquote',
  codeBlock: 'codeBlock',
  horizontalRule: 'horizontalRule',
  hardBreak: 'hardBreak',
  image: 'image',
  table: 'table',
  tableRow: 'tableRow',
  tableHeader: 'tableHeader',
  tableCell: 'tableCell',
  mathBlock: 'mathBlock',
  rawBlock: 'rawBlock',
  rawInline: 'rawInline',
} as const;
export type RichTextNodeName = (typeof RICH_TEXT_NODE)[keyof typeof RICH_TEXT_NODE];

/** A table cell's alignment (GFM's delimiter row). */
export type RichTextAlign = 'left' | 'center' | 'right';

export interface RichTextMarkJson {
  readonly type: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
}

/** One node of the document, as Tiptap's `getJSON()` writes it (its `JSONContent`). */
export interface RichTextNodeJson {
  readonly type: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly content?: readonly RichTextNodeJson[];
  readonly marks?: readonly RichTextMarkJson[];
  readonly text?: string;
}

/** A whole document: `{ type: 'doc', content: [...] }`. */
export interface RichTextDocJson extends RichTextNodeJson {
  readonly type: 'doc';
}

/** The empty document (one empty paragraph: what an editor shows for ""). */
export const EMPTY_RICH_TEXT_DOC: RichTextDocJson = { type: 'doc', content: [{ type: 'paragraph' }] };

/** URL schemes a link or image may keep in a rich-text document; the worker keeps anything else as raw markdown. */
const SAFE_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:', 'mailto:']);
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * True when `url` may be a live link or image source in the editor: http(s), mailto, a relative path or an
 * in-page anchor (never `javascript:`, `data:` or a scheme-relative `//host`). Opening one still goes through the
 * platform's external-URL policy.
 */
export function isRichTextSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!HAS_SCHEME.test(trimmed)) return !trimmed.startsWith('//');
  try {
    return SAFE_SCHEMES.has(new URL(trimmed).protocol);
  } catch {
    return false;
  }
}

/** A string attribute, or `fallback` when absent or not a string. */
export function stringAttr(node: RichTextNodeJson | RichTextMarkJson, name: string, fallback = ''): string {
  const value = node.attrs?.[name];
  return typeof value === 'string' ? value : fallback;
}

/** A number attribute, or `fallback` when absent or not a finite number. */
export function numberAttr(node: RichTextNodeJson | RichTextMarkJson, name: string, fallback: number): number {
  const value = node.attrs?.[name];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The plain text of a node (its text nodes, joined; a hard break is a newline). */
export function richTextPlainText(node: RichTextNodeJson): string {
  if (node.type === RICH_TEXT_NODE.text) return node.text ?? '';
  if (node.type === RICH_TEXT_NODE.hardBreak) return '\n';
  return (node.content ?? []).map(richTextPlainText).join('');
}

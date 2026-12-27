/**
 * Markdown → the rich-text editor's document (src/lib/rich-text.ts), worker only: the rich-text editor
 * (packages/ui/src/RichText) loads markdown through this, so parsing stays off the UI thread like every other markdown
 * parse. The editor serialises back to markdown itself (a pure walk, packages/ui/src/RichText/format/markdown.ts); the
 * round-trip suite (tests/unit/rich-text/round-trip.test.ts) holds the two directions together.
 *
 * The same parser as rendering (`Pipeline.parse`: CommonMark + GFM, TeX math with CAPABILITIES.chat.math, the
 * guard against pathological input), then one walk over the mdast:
 *  - every construct the editor has a node or mark for becomes it (headings, lists and task lists, quotes, code,
 *    tables with their alignment, images, links, emphasis, strike, inline code, math, hard breaks);
 *  - everything else keeps its exact source as a `rawBlock` / `rawInline` node (raw HTML other than `<br>`,
 *    footnotes and their definitions, reference-style links and images and their definitions), so a round trip
 *    never drops content the editor cannot show;
 *  - a link or image whose URL is not http(s), mailto, a relative path or an in-page anchor (`javascript:` and
 *    the like) is kept as raw source too: the editor never holds a live unsafe URL;
 *  - a list that mixes task items and plain items is split into runs of one kind (an editor list holds one
 *    kind), and a loose list keeps `tight: false`.
 */
import type {
  Blockquote,
  Code,
  Heading,
  Image,
  Link,
  List,
  ListItem,
  Nodes as MdastNodes,
  PhrasingContent,
  Root as MdastRoot,
  RootContent as MdastRootContent,
  Table,
} from 'mdast';
import {
  isRichTextSafeUrl,
  RICH_TEXT_NODE as N,
  type RichTextAlign,
  type RichTextDocJson,
  type RichTextMarkJson,
  type RichTextNodeJson,
} from '../../lib/rich-text.ts';
import { guardText, normalizeNewlines } from './guard.ts';
import type { Pipeline } from './pipeline.ts';

const LINE_BREAK_HTML = /^<br\s*\/?>$/i;

interface Context {
  /** The newline-normalised source the offsets point into (raw nodes keep slices of it). */
  readonly source: string;
}

/** The source text a node was parsed from ('' when it has no position). */
function sourceOf(node: MdastNodes, context: Context): string {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  return start === undefined || end === undefined ? '' : context.source.slice(start, end);
}

const rawBlock = (source: string): RichTextNodeJson => ({ type: N.rawBlock, attrs: { source } });
const rawInline = (source: string): RichTextNodeJson => ({ type: N.rawInline, attrs: { source } });

function withMarks(node: RichTextNodeJson, marks: readonly RichTextMarkJson[]): RichTextNodeJson {
  return marks.length === 0 ? node : { ...node, marks };
}

function textNode(text: string, marks: readonly RichTextMarkJson[]): RichTextNodeJson[] {
  return text === '' ? [] : [withMarks({ type: N.text, text }, marks)];
}

/** Adjacent text nodes with the same marks merged (the editor would merge them anyway; the JSON stays canonical). */
function mergeText(nodes: readonly RichTextNodeJson[]): RichTextNodeJson[] {
  const out: RichTextNodeJson[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (
      last?.type === N.text &&
      node.type === N.text &&
      JSON.stringify(last.marks ?? []) === JSON.stringify(node.marks ?? [])
    ) {
      out[out.length - 1] = { ...last, text: (last.text ?? '') + (node.text ?? '') };
    } else {
      out.push(node);
    }
  }
  return out;
}

function inline(
  nodes: readonly PhrasingContent[],
  marks: readonly RichTextMarkJson[],
  context: Context,
): RichTextNodeJson[] {
  return mergeText(nodes.flatMap((node) => phrasing(node, marks, context)));
}

function linkMark(node: Link): RichTextMarkJson {
  return { type: 'link', attrs: { href: node.url, title: node.title ?? null } };
}

function imageNode(node: Image): RichTextNodeJson {
  return { type: N.image, attrs: { src: node.url, alt: node.alt ?? '', title: node.title ?? null } };
}

function phrasing(node: PhrasingContent, marks: readonly RichTextMarkJson[], context: Context): RichTextNodeJson[] {
  switch (node.type) {
    case 'text':
      return textNode(node.value, marks);
    case 'emphasis':
      return inline(node.children, [...marks, { type: 'italic' }], context);
    case 'strong':
      return inline(node.children, [...marks, { type: 'bold' }], context);
    case 'delete':
      return inline(node.children, [...marks, { type: 'strike' }], context);
    case 'inlineCode':
      return textNode(node.value, [...marks.filter((mark) => mark.type !== 'math'), { type: 'code' }]);
    case 'inlineMath':
      // Math is a mark that excludes the others (like a code span in markdown: nothing formats inside it).
      return textNode(node.value, [{ type: 'math' }]);
    case 'break':
      return [{ type: N.hardBreak }];
    case 'link':
      if (!isRichTextSafeUrl(node.url)) return [withMarks(rawInline(sourceOf(node, context)), marks)];
      return inline(node.children, [...marks, linkMark(node)], context);
    case 'image':
      if (!isRichTextSafeUrl(node.url)) return [withMarks(rawInline(sourceOf(node, context)), marks)];
      return [
        withMarks(
          imageNode(node),
          marks.filter((mark) => mark.type === 'link'),
        ),
      ];
    case 'html':
      return LINE_BREAK_HTML.test(node.value.trim()) ? [{ type: N.hardBreak }] : [rawInline(node.value)];
    default:
      // footnoteReference, linkReference, imageReference: kept exactly as written.
      return [withMarks(rawInline(sourceOf(node, context)), marks)];
  }
}

/** A textblock's content, or nothing (an empty paragraph has no `content`). */
function textblock(type: string, content: RichTextNodeJson[], attrs?: Record<string, unknown>): RichTextNodeJson {
  return {
    type,
    ...(attrs === undefined ? {} : { attrs }),
    ...(content.length === 0 ? {} : { content }),
  };
}

function paragraphOf(nodes: readonly PhrasingContent[], context: Context): RichTextNodeJson {
  return textblock(N.paragraph, inline(nodes, [], context));
}

function heading(node: Heading, context: Context): RichTextNodeJson {
  return textblock(N.heading, inline(node.children, [], context), { level: node.depth });
}

function codeBlock(node: Code): RichTextNodeJson {
  const language = node.lang === null || node.lang === undefined || node.lang === '' ? null : node.lang;
  return textblock(N.codeBlock, node.value === '' ? [] : [{ type: N.text, text: node.value }], { language });
}

function blockquote(node: Blockquote, context: Context): RichTextNodeJson {
  const content = blocks(node.children, context);
  return { type: N.blockquote, content: content.length === 0 ? [{ type: N.paragraph }] : content };
}

/** An item's blocks, starting with a paragraph (the editor's list items always do). */
function itemContent(item: ListItem, context: Context): RichTextNodeJson[] {
  const content = blocks(item.children, context);
  return content[0]?.type === N.paragraph ? content : [{ type: N.paragraph }, ...content];
}

/**
 * GFM needs text after a task's box (`- [ ]` alone is a plain item reading "[ ]"), so an empty task is written
 * `- [ ] &#x20;`: a lone space that reads back as an empty task here.
 */
function emptyTaskText(content: RichTextNodeJson[]): RichTextNodeJson[] {
  const [first, ...rest] = content;
  const only = first?.content?.[0];
  if (first?.type !== N.paragraph || first.content?.length !== 1 || only?.type !== N.text || only.text !== ' ') {
    return content;
  }
  return [{ type: N.paragraph }, ...rest];
}

function list(node: List, context: Context): RichTextNodeJson[] {
  const tight = node.spread !== true && !node.children.some((item) => item.spread === true);
  // Runs of one kind: task items (checked set) or plain ones.
  const runs: ListItem[][] = [];
  for (const item of node.children) {
    const task = typeof item.checked === 'boolean';
    const run = runs[runs.length - 1];
    const runIsTask = run !== undefined && typeof run[0]?.checked === 'boolean';
    if (run !== undefined && runIsTask === task) run.push(item);
    else runs.push([item]);
  }
  let start = node.start ?? 1;
  return runs.map((run) => {
    const task = typeof run[0]?.checked === 'boolean';
    if (task) {
      return {
        type: N.taskList,
        attrs: { tight },
        content: run.map((item) => ({
          type: N.taskItem,
          attrs: { checked: item.checked === true },
          content: emptyTaskText(itemContent(item, context)),
        })),
      };
    }
    const items = run.map((item) => ({ type: N.listItem, content: itemContent(item, context) }));
    if (node.ordered === true) {
      const attrs = { start, tight };
      start += run.length;
      return { type: N.orderedList, attrs, content: items };
    }
    return { type: N.bulletList, attrs: { tight }, content: items };
  });
}

function table(node: Table, context: Context): RichTextNodeJson {
  const align = node.align ?? [];
  return {
    type: N.table,
    content: node.children.map((row, rowIndex) => ({
      type: N.tableRow,
      content: row.children.map((cell, column) => {
        const cellAlign: RichTextAlign | null = align[column] ?? null;
        return {
          type: rowIndex === 0 ? N.tableHeader : N.tableCell,
          attrs: { align: cellAlign },
          content: [paragraphOf(cell.children, context)],
        };
      }),
    })),
  };
}

function block(node: MdastRootContent, context: Context): RichTextNodeJson[] {
  switch (node.type) {
    case 'paragraph':
      return [paragraphOf(node.children, context)];
    case 'heading':
      return [heading(node, context)];
    case 'thematicBreak':
      return [{ type: N.horizontalRule }];
    case 'blockquote':
      return [blockquote(node, context)];
    case 'list':
      return list(node, context);
    case 'code':
      return [codeBlock(node)];
    case 'math':
      return [textblock(N.mathBlock, node.value === '' ? [] : [{ type: N.text, text: node.value }])];
    case 'table':
      return [table(node, context)];
    case 'html':
      return [rawBlock(node.value)];
    default: {
      // definition, footnoteDefinition, yaml, and anything a later parser extension adds: kept as written.
      const source = sourceOf(node, context);
      return source === '' ? [] : [rawBlock(source)];
    }
  }
}

function blocks(nodes: readonly MdastRootContent[], context: Context): RichTextNodeJson[] {
  return nodes.flatMap((node) => block(node, context));
}

/** The editor document for a markdown root parsed from `source` (newline-normalised, as the offsets assume). */
export function mdastToEditorDoc(root: MdastRoot, source: string): RichTextDocJson {
  const content = blocks(root.children, { source });
  return { type: N.doc, content: content.length === 0 ? [{ type: N.paragraph }] : content };
}

/** Markdown → the editor's document, through the rendering pipeline's parser. */
export function markdownToEditorDoc(pipeline: Pipeline, markdown: string): RichTextDocJson {
  const source = normalizeNewlines(markdown);
  // The guard neutralises characters one for one, so the parse's offsets point into `source` as well.
  return mdastToEditorDoc(pipeline.parse(guardText(source)), source);
}

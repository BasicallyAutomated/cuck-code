/**
 * Markdown in the terminal: the reply's markdown (GFM: tables, task lists, strikethrough) parsed by the same
 * parser as the app (remark), rendered as styled text — headings in the accent, `code` in the string colour, links
 * underlined with their address, lists and quotes indented, fenced code highlighted by the app's own highlighter
 * (src/workers/markdown/highlight.ts: lowlight's common grammars, mapped onto the brand's syntax colours).
 * Streaming-safe: an unfinished reply (an open fence, half a table) still renders.
 *
 * Never HTML: raw HTML in a reply prints as the text it is.
 */
import type { Nodes, Parents, PhrasingContent, Root, RootContent, Table } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { highlightSegments } from '../../../../src/workers/markdown/highlight.ts';
import { stripAnsi, type Painter } from './colors.ts';

const parser = unified().use(remarkParse).use(remarkGfm);
/** Table cells are measured in user-perceived characters (an emoji or an accented letter is one). */
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function parseMarkdown(source: string): Root {
  return parser.parse(source);
}

const indentLines = (text: string, first: string, rest: string): string =>
  text
    .split('\n')
    .map((line, index) => (index === 0 ? first : rest) + line)
    .join('\n');

function inline(nodes: readonly PhrasingContent[], painter: Painter): string {
  return nodes.map((node) => phrasing(node, painter)).join('');
}

function phrasing(node: PhrasingContent, painter: Painter): string {
  switch (node.type) {
    case 'text':
      return node.value;
    case 'strong':
      return painter.bold(inline(node.children, painter));
    case 'emphasis':
      return painter.italic(inline(node.children, painter));
    case 'delete':
      return painter.dim(inline(node.children, painter));
    case 'inlineCode':
      // The code colour (violet), never the string green: green is what passed.
      return painter.syntax('builtIn', node.value);
    case 'break':
      return '\n';
    case 'link': {
      const label = inline(node.children, painter);
      return label === node.url
        ? painter.underline(label)
        : `${painter.underline(label)} ${painter.dim(`(${node.url})`)}`;
    }
    case 'image':
      return painter.dim(`[${node.alt ?? ''}](${node.url})`);
    case 'html':
      return node.value;
    case 'footnoteReference':
      return painter.dim(`[^${node.identifier}]`);
    case 'linkReference':
    case 'imageReference':
      return 'children' in node ? inline(node.children, painter) : '';
  }
}

function code(value: string, lang: string | null | undefined, painter: Painter): string {
  const body = highlightSegments(value, lang ?? undefined)
    .map((segment) => painter.syntax(segment.scope, segment.text))
    .join('');
  const label = lang === null || lang === undefined || lang === '' ? '' : `${painter.dim(lang)}\n`;
  return label + indentLines(body, '  ', '  ');
}

function table(node: Table, painter: Painter): string {
  const rows = node.children.map((row) => row.children.map((cell) => inline(cell.children, painter)));
  const plainWidth = (text: string): number => Array.from(graphemes.segment(stripAnsi(text))).length;
  const widths: number[] = [];
  for (const row of rows)
    row.forEach((cell, index) => (widths[index] = Math.max(widths[index] ?? 0, plainWidth(cell))));
  const format = (row: readonly string[]): string =>
    row.map((cell, index) => cell + ' '.repeat(Math.max(0, (widths[index] ?? 0) - plainWidth(cell)))).join('  ');
  const [head, ...body] = rows;
  const rule = painter.dim(widths.map((width) => '─'.repeat(width)).join('  '));
  return [head ? painter.bold(format(head)) : '', rule, ...body.map(format)].join('\n');
}

function block(node: RootContent, painter: Painter): string {
  switch (node.type) {
    case 'heading':
      return painter.bold(inline(node.children, painter));
    case 'paragraph':
      return inline(node.children, painter);
    case 'code':
      return code(node.value, node.lang, painter);
    case 'blockquote':
      return indentLines(
        blocks(node, painter),
        painter.faint(`${painter.glyphs.gutter} `),
        painter.faint(`${painter.glyphs.gutter} `),
      );
    case 'list': {
      const start = node.start ?? 1;
      return node.children
        .map((item, index) => {
          const { todo } = painter.glyphs;
          const check = item.checked === true ? `${todo.done} ` : item.checked === false ? `${todo.open} ` : '';
          const bullet = node.ordered === true ? `${String(start + index)}. ` : `${painter.glyphs.step} `;
          const body = item.children.map((child) => block(child, painter)).join(item.spread === true ? '\n\n' : '\n');
          return indentLines(check + body, painter.muted(bullet), ' '.repeat(bullet.length));
        })
        .join(node.spread === true ? '\n\n' : '\n');
    }
    case 'thematicBreak':
      return painter.dim('────────');
    case 'table':
      return table(node, painter);
    case 'html':
      return node.value;
    case 'definition':
      return '';
    case 'footnoteDefinition':
      return painter.dim(`[^${node.identifier}]: `) + blocks(node, painter);
    default:
      return 'children' in node ? blocks(node, painter) : 'value' in node ? node.value : '';
  }
}

function blocks(node: Parents, painter: Painter): string {
  return (node.children as readonly Nodes[])
    .map((child) => block(child as RootContent, painter))
    .filter((text) => text !== '')
    .join('\n\n');
}

/** The markdown as terminal text (escape codes per `painter`; plain when it has none). */
export function renderMarkdown(source: string, painter: Painter): string {
  return blocks(parseMarkdown(source), painter);
}

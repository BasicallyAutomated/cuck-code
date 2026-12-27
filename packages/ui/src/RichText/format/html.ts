/**
 * The rich-text document (src/lib/rich-text.ts) → sanitized HTML, for surfaces that send HTML (Mail compose,
 * later). Schema-based serialisation: the output is built from the document's own nodes and marks through an
 * allowlist, never from HTML someone typed, so it is sanitized by construction:
 *  - only the tags below, each with only its listed attributes; every text and attribute value is escaped;
 *  - links keep only http(s) and mailto URLs (others become their text) and get `rel="noopener noreferrer"`;
 *  - images keep only http(s) sources (others become their alt text); no `style`, no event handler, no `class`
 *    except `language-*` on code;
 *  - raw markdown (`rawBlock` / `rawInline`) is written as escaped text, never as markup;
 *  - math is written as its TeX source in `code` (mail clients have no math renderer).
 * A pure function (no DOM): it runs anywhere, the same in tests.
 */
import {
  RICH_TEXT_NODE as N,
  numberAttr,
  stringAttr,
  type RichTextMarkJson,
  type RichTextNodeJson,
} from '../../lib/rich-text.ts';
import { CITATION_NODE } from './citations.ts';

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Text and attribute values, escaped for HTML. */
export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);

function safeUrl(url: string, schemes: readonly string[]): string | undefined {
  try {
    const parsed = new URL(url.trim());
    if (!schemes.includes(parsed.protocol)) return undefined;
    if (parsed.username !== '' || parsed.password !== '') return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

const LINK_SCHEMES = ['http:', 'https:', 'mailto:'] as const;
const IMAGE_SCHEMES = ['http:', 'https:'] as const;
const LANGUAGE = /^[\w#+.-]{1,32}$/;

const MARK_RANK: Readonly<Record<string, number>> = { link: 0, bold: 1, italic: 2, strike: 3, code: 4, math: 4 };

type Attributes = Readonly<Record<string, string | true | undefined>>;

/** An opening tag with escaped attributes (`true`: a boolean attribute; `undefined`: left out). */
function openTag(tag: string, attributes: Attributes = {}): string {
  let written = '';
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined) continue;
    written += value === true ? ` ${name}` : ` ${name}="${escapeHtml(value)}"`;
  }
  return `<${tag}${written}>`;
}

const closeTag = (tag: string): string => `</${tag}>`;

/** An element around already-written (escaped) content. */
const element = (tag: string, content: string, attributes: Attributes = {}): string =>
  `${openTag(tag, attributes)}${content}${closeTag(tag)}`;

function openMark(mark: RichTextMarkJson): string {
  switch (mark.type) {
    case 'bold':
      return '<strong>';
    case 'italic':
      return '<em>';
    case 'strike':
      return '<s>';
    case 'code':
    case 'math':
      return '<code>';
    case 'link': {
      const href = safeUrl(stringAttr(mark, 'href'), LINK_SCHEMES);
      return href === undefined ? '' : openTag('a', { href, rel: 'noopener noreferrer' });
    }
    default:
      return '';
  }
}

function closeMark(mark: RichTextMarkJson): string {
  switch (mark.type) {
    case 'bold':
      return '</strong>';
    case 'italic':
      return '</em>';
    case 'strike':
      return '</s>';
    case 'code':
    case 'math':
      return '</code>';
    case 'link':
      return safeUrl(stringAttr(mark, 'href'), LINK_SCHEMES) === undefined ? '' : '</a>';
    default:
      return '';
  }
}

function inlineNode(node: RichTextNodeJson): string {
  switch (node.type) {
    case N.text:
      return escapeHtml(node.text ?? '');
    case N.hardBreak:
      return '<br>';
    case N.image: {
      const src = safeUrl(stringAttr(node, 'src'), IMAGE_SCHEMES);
      const alt = stringAttr(node, 'alt');
      if (src === undefined) return escapeHtml(alt);
      const title = stringAttr(node, 'title');
      return openTag('img', { src, alt, title: title === '' ? undefined : title });
    }
    case N.rawInline:
      return escapeHtml(stringAttr(node, 'source'));
    case CITATION_NODE:
      // A citation in HTML: its number in brackets (the HTML formats keep no footnotes).
      return escapeHtml(`[${stringAttr(node, 'label')}]`);
    default:
      return escapeHtml(node.text ?? (node.content ?? []).map((child) => child.text ?? '').join(''));
  }
}

/** Inline content with its marks, nested consistently (a mark that continues stays open). */
function inline(nodes: readonly RichTextNodeJson[]): string {
  let out = '';
  const open: RichTextMarkJson[] = [];
  const same = (a: RichTextMarkJson, b: RichTextMarkJson): boolean =>
    a.type === b.type && JSON.stringify(a.attrs ?? {}) === JSON.stringify(b.attrs ?? {});
  for (const node of nodes) {
    const marks = [...(node.marks ?? [])].sort((a, b) => (MARK_RANK[a.type] ?? 5) - (MARK_RANK[b.type] ?? 5));
    let keep = 0;
    while (keep < open.length && keep < marks.length) {
      const current = open[keep];
      const wanted = marks[keep];
      if (current === undefined || wanted === undefined || !same(current, wanted)) break;
      keep++;
    }
    for (const mark of open.splice(keep).reverse()) out += closeMark(mark);
    for (const mark of marks.slice(keep)) {
      out += openMark(mark);
      open.push(mark);
    }
    out += inlineNode(node);
  }
  for (const mark of open.reverse()) out += closeMark(mark);
  return out;
}

const textOf = (node: RichTextNodeJson): string => (node.content ?? []).map((child) => child.text ?? '').join('');

function cellAlign(node: RichTextNodeJson): Attributes {
  const align = node.attrs?.['align'];
  return align === 'left' || align === 'center' || align === 'right' ? { align } : {};
}

function block(node: RichTextNodeJson): string {
  const children = node.content ?? [];
  switch (node.type) {
    case N.paragraph:
      return `<p>${inline(children)}</p>`;
    case N.heading: {
      const level = Math.min(6, Math.max(1, numberAttr(node, 'level', 1)));
      return `<h${String(level)}>${inline(children)}</h${String(level)}>`;
    }
    case N.blockquote:
      return `<blockquote>${blocks(children)}</blockquote>`;
    case N.bulletList:
      return `<ul>${blocks(children)}</ul>`;
    case N.orderedList: {
      const start = numberAttr(node, 'start', 1);
      return element('ol', blocks(children), { start: start === 1 ? undefined : String(start) });
    }
    case N.listItem:
      return `<li>${blocks(children)}</li>`;
    case N.taskList:
      return element('ul', blocks(children), { 'data-type': 'taskList' });
    case N.taskItem: {
      const checked = node.attrs?.['checked'] === true;
      const box = openTag('input', { type: 'checkbox', disabled: true, checked: checked ? true : undefined });
      return element('li', `${box} ${blocks(children)}`, { 'data-checked': String(checked) });
    }
    case N.codeBlock: {
      const language = stringAttr(node, 'language');
      const attributes = LANGUAGE.test(language) ? { class: `language-${language}` } : {};
      return element('pre', element('code', escapeHtml(textOf(node)), attributes));
    }
    case N.mathBlock:
      return element('pre', element('code', escapeHtml(textOf(node)), { class: 'language-math' }));
    case N.horizontalRule:
      return '<hr>';
    case N.table: {
      const [head, ...body] = children;
      const row = (cells: readonly RichTextNodeJson[], tag: 'th' | 'td'): string =>
        element(
          'tr',
          cells
            .map((cell) =>
              element(tag, (cell.content ?? []).map((p) => inline(p.content ?? [])).join('<br>'), cellAlign(cell)),
            )
            .join(''),
        );
      return `<table><thead>${head === undefined ? '' : row(head.content ?? [], 'th')}</thead><tbody>${body
        .map((r) => row(r.content ?? [], 'td'))
        .join('')}</tbody></table>`;
    }
    case N.rawBlock:
      return `<pre>${escapeHtml(stringAttr(node, 'source'))}</pre>`;
    case N.image:
      return `<p>${inlineNode(node)}</p>`;
    default:
      return children.some((child) => child.type === N.text) ? `<p>${inline(children)}</p>` : blocks(children);
  }
}

function blocks(nodes: readonly RichTextNodeJson[]): string {
  return nodes.map(block).join('');
}

/** A rich-text document (or any node) → sanitized HTML ('' for an empty document). */
export function toSafeHtml(doc: RichTextNodeJson): string {
  const content = doc.type === N.doc ? (doc.content ?? []) : [doc];
  if (content.every((node) => node.type === N.paragraph && (node.content ?? []).length === 0)) return '';
  return blocks(content);
}

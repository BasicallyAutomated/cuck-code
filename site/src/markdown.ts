/**
 * Markdown → HTML for the docs site, at build time: remark-parse + remark-gfm → mdast → remark-rehype → hast,
 * then the app's own pieces: code highlighted by src/workers/markdown/highlight.ts (the brand's `syn-*` classes,
 * the same grammars as the chat), serialized by src/workers/markdown/html.ts.
 *
 * The docs are trusted repo content, but raw HTML in them is still dropped (remark-rehype without
 * `allowDangerousHtml`): doc markers like `<!-- feature: x -->` and GENERATED regions never reach a page.
 *
 *  - The first `# heading` is the page title (the layout draws it), not part of the body.
 *  - h2/h3 get GitHub-style ids (links written for the repo land on the same heading) and feed "On this page".
 *  - Links: `resolveLink` maps every relative URL (another doc, a repo file); null renders the link as its text.
 *    Relative images render as their alt text.
 *  - Tables sit in a focusable scroll container (wide tables scroll on phones, keyboard included).
 */
import type { Element, ElementContent, Root as HastRoot, RootContent as HastContent } from 'hast';
import type { Root as MdastRoot, RootContent as MdastContent, PhrasingContent } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import { highlightSegments, segmentsToHast } from '../../src/workers/markdown/highlight.ts';
import { hastToHtml } from '../../src/workers/markdown/html.ts';
import { slugify } from './text.ts';

export interface DocHeading {
  readonly depth: 2 | 3;
  readonly id: string;
  readonly text: string;
}

export interface RenderedMarkdown {
  /** The first h1's text, or null. */
  readonly title: string | null;
  /** Serialized body (title removed). */
  readonly html: string;
  readonly headings: readonly DocHeading[];
  /** Plain text of the body (the search index). */
  readonly text: string;
}

export interface MarkdownOptions {
  /** A relative URL as written in the doc → the URL to link to, or null for plain text. */
  readonly resolveLink: (url: string) => string | null;
  /** Table scroll container label (`aria-label`): the table's own region. */
  readonly tableLabel?: string;
}

const ABSOLUTE = /^[a-z][a-z\d+.-]*:/i;
const FENCE_LANGUAGE = /^[\w#+.-]{1,32}$/;

const parser = unified().use(remarkParse).use(remarkGfm, { singleTilde: false }).freeze();
const toHast = unified().use(remarkRehype).freeze();

function mdText(node: MdastContent | MdastRoot): string {
  if ('value' in node && typeof node.value === 'string') return node.value;
  if ('children' in node) return (node.children as MdastContent[]).map(mdText).join('');
  return '';
}

/** Relative links resolved (or unwrapped), relative images replaced by their alt text. In place. */
function rewriteLinks(parent: MdastRoot | MdastContent, options: MarkdownOptions): void {
  if (!('children' in parent)) return;
  const children = parent.children as MdastContent[];
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (child === undefined) continue;
    if (child.type === 'link' && !ABSOLUTE.test(child.url) && !child.url.startsWith('#')) {
      const target = options.resolveLink(child.url);
      if (target === null) {
        children.splice(index, 1, ...(child.children as MdastContent[]));
        index--;
        continue;
      }
      child.url = target;
    }
    if (child.type === 'image' && !ABSOLUTE.test(child.url)) {
      children.splice(index, 1, { type: 'text', value: child.alt ?? '' } satisfies PhrasingContent);
      continue;
    }
    rewriteLinks(child, options);
  }
}

function hastText(node: HastContent | HastRoot): string {
  if (node.type === 'text') return node.value;
  if (node.type === 'element' || node.type === 'root') return (node.children as HastContent[]).map(hastText).join('');
  return '';
}

function classes(element: Element): string[] {
  const value = element.properties.className;
  return Array.isArray(value) ? value.map(String) : [];
}

/** `pre > code.language-x` → highlighted `pre.c-code` with a `data-language`. */
function highlight(pre: Element): void {
  const code = pre.children.find((child): child is Element => child.type === 'element' && child.tagName === 'code');
  if (code === undefined) return;
  const language = classes(code)
    .find((name) => name.startsWith('language-'))
    ?.slice('language-'.length);
  const valid = language !== undefined && FENCE_LANGUAGE.test(language) ? language : undefined;
  const source = hastText(code).replace(/\n$/, '');
  code.properties = {};
  code.children = segmentsToHast(highlightSegments(source, valid));
  pre.properties = { className: ['c-code'], ...(valid === undefined ? {} : { dataLanguage: valid }), tabIndex: 0 };
}

function decorate(root: HastRoot, headings: DocHeading[], options: MarkdownOptions): void {
  const seen = new Map<string, number>();
  const visit = (parent: HastRoot | Element): void => {
    const children = parent.children as ElementContent[];
    for (let index = 0; index < children.length; index++) {
      const child = children[index];
      if (child?.type !== 'element') continue;
      if (child.tagName === 'h2' || child.tagName === 'h3' || child.tagName === 'h4') {
        const text = hastText(child);
        const id = slugify(text, seen);
        child.properties = { ...child.properties, id };
        if (child.tagName !== 'h4') headings.push({ depth: child.tagName === 'h2' ? 2 : 3, id, text });
        continue;
      }
      if (child.tagName === 'pre') {
        highlight(child);
        continue;
      }
      if (child.tagName === 'table') {
        children[index] = {
          type: 'element',
          tagName: 'div',
          properties: {
            className: ['c-table-scroll'],
            tabIndex: 0,
            role: 'region',
            ...(options.tableLabel === undefined ? {} : { ariaLabel: options.tableLabel }),
          },
          children: [child],
        };
      }
      visit(child);
    }
  };
  visit(root);
}

export function renderMarkdown(source: string, options: MarkdownOptions): RenderedMarkdown {
  const tree = parser.parse(source);
  let title: string | null = null;
  const first = tree.children.findIndex((node) => node.type === 'heading' && node.depth === 1);
  if (first !== -1) {
    const heading = tree.children[first];
    if (heading) title = mdText(heading).trim();
    tree.children.splice(first, 1);
  }
  rewriteLinks(tree, options);
  const hast: HastRoot = toHast.runSync(tree);
  const headings: DocHeading[] = [];
  decorate(hast, headings, options);
  return {
    title,
    html: hastToHtml(hast),
    headings,
    text: hastText(hast).replace(/\s+/g, ' ').trim(),
  };
}

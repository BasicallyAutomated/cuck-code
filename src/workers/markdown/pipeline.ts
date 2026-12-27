/**
 * The markdown pipeline (worker only; lint keeps these packages off the UI thread):
 *
 *   parse:   unified + remark-parse + remark-gfm{singleTilde:false} → mdast (nesting depth capped; long
 *            word runs broken up for GFM's autolink-literal scan, see breakLongRuns)
 *   render:  remark-rehype{allowDangerousHtml, clobberPrefix:'', footnote labels from the catalog,
 *            footnoteBackContent:''} → raw-to-text → rehype-sanitize(SANITIZE_SCHEMA) → link/image policy
 *            → math (KaTeX → MathML, CAPABILITIES.chat.math; ./math.ts) → citation markers ("[n]",
 *            CAPABILITIES.chat.citations; ./citations.ts) → mentions ("@handle",
 *            CAPABILITIES.messaging.mentions; ./mentions.ts) → code (lowlight, hljs → syn-*) → structure (task
 *            lists, images) → per-message id namespacing → position-stripped hast + raw code strings
 *   math:    with CAPABILITIES.chat.math, micromark-extension-math reads `$…$` / `$$…$$` at parse time
 *
 * Raw HTML is shown literally (never interpreted): it reaches hast as `raw` nodes only so it can be turned
 * into text before sanitizing. Everything after sanitizing only removes or restructures, except trusted
 * additions (highlight spans, data-* hooks) that never take content from user-controlled attributes.
 */
import type { Element, Root as HastRoot, RootContent as HastRootContent } from 'hast';
import type { Nodes as MdastNodes, Root as MdastRoot, RootContent as MdastRootContent } from 'mdast';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { mathFromMarkdown } from 'mdast-util-math';
import { math as mathSyntax } from 'micromark-extension-math';
import { unified, type Processor } from 'unified';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { markCitations } from './citations.ts';
import { dropMemoryMarkers } from './memory-markers.ts';
import { markMentions } from './mentions.ts';
import { applyMath } from './math.ts';
import type { MarkdownStrings } from './protocol.ts';
import { backrefNumber, footnoteHandlers } from './footnotes.ts';
import { RUN_BREAK, hasSentinels, restoreSentinels } from './guard.ts';
import { highlightSegments, segmentsToHast } from './highlight.ts';
import { applyLinkPolicy, textContent } from './policy.ts';
import { SANITIZE_SCHEMA } from './schema.ts';

/** Deeper mdast nesting is flattened to text: renderers (and React) recurse per level. */
export const MAX_TREE_DEPTH = 48;
/** Longest run of e-mail/URL word characters GFM's autolink-literal scan sees in one piece. */
export const MAX_AUTOLINK_RUN = 256;
const LONG_RUN = new RegExp(`[-.\\w+]{${String(MAX_AUTOLINK_RUN + 1)},}`, 'g');
const RUN_PIECE = new RegExp(`[^]{${String(MAX_AUTOLINK_RUN)}}(?=[^])`, 'g');

const FENCE_LANGUAGE = /^[\w#+.-]{1,32}$/;

export interface RenderOutput {
  readonly hast: HastRoot;
  /** Raw source of each code block (`pre`) in document order; `pre.dataCodeIndex` points here. */
  readonly codeTexts: readonly string[];
  /** Nodes in `hast` (cache budgets are counted in hast nodes). */
  readonly nodeCount: number;
}

export interface Pipeline {
  parse(source: string): MdastRoot;
  /** Converts mdast (blocks plus any definitions they need) to safe, namespaced hast. */
  render(root: MdastRoot, idPrefix: string): RenderOutput;
}

/** A fence's language as rendered (`language-x` class word), or undefined when unusable. */
export function fenceLanguage(lang: string | null | undefined): string | undefined {
  return typeof lang === 'string' && FENCE_LANGUAGE.test(lang) ? lang : undefined;
}

// ── mdast helpers ────────────────────────────────────────────────────────────────────────────────

const PHRASING_TYPES: ReadonlySet<string> = new Set([
  'text',
  'emphasis',
  'strong',
  'delete',
  'inlineCode',
  'break',
  'link',
  'linkReference',
  'image',
  'imageReference',
  'footnoteReference',
  'html',
]);

/** Literal text of an mdast subtree (iterative). */
export function mdastText(node: MdastNodes): string {
  let text = '';
  const stack: MdastNodes[] = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) break;
    if ('value' in current && typeof current.value === 'string') text += current.value;
    if ('children' in current) {
      for (let i = current.children.length - 1; i >= 0; i--) {
        const child = current.children[i];
        if (child) stack.push(child);
      }
    }
  }
  return text;
}

/**
 * Turns the guard's sentinels (see guard.ts) back into the characters they stand for, in every string of
 * the tree (text, code, URLs, titles, alt text, labels): micromark has already read them as plain text.
 */
function restoreTree(root: MdastRoot): void {
  const stack: MdastNodes[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) break;
    const fields = node as unknown as Record<string, unknown>;
    for (const key of Object.keys(fields)) {
      const value = fields[key];
      if (typeof value === 'string' && hasSentinels(value)) fields[key] = restoreSentinels(value);
    }
    if ('children' in node) for (const child of node.children) stack.push(child);
  }
}

/** Replaces every node nested deeper than MAX_TREE_DEPTH by its text (in a paragraph when block-level). */
function capDepth(root: MdastRoot): void {
  const stack: { readonly node: MdastNodes; readonly depth: number }[] = [{ node: root, depth: 0 }];
  while (stack.length > 0) {
    const entry = stack.pop();
    if (!entry) break;
    const { node, depth } = entry;
    if (!('children' in node)) continue;
    const children = node.children as MdastRootContent[];
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (!child) continue;
      if (depth + 1 >= MAX_TREE_DEPTH && 'children' in child) {
        const value = mdastText(child);
        children[i] = PHRASING_TYPES.has(child.type)
          ? { type: 'text', value }
          : { type: 'paragraph', children: [{ type: 'text', value }] };
        continue;
      }
      stack.push({ node: child, depth: depth + 1 });
    }
  }
}

/**
 * mdast-util-gfm-autolink-literal finds e-mail addresses with `(?<=^|\s|\p{P}|\p{S})([-.\w+]+)@…` over
 * every text node: from each start inside a run of `[-.\w+]` it scans to the end of the run, so a long
 * run with many starts and no address (`a.a.a.…`, a line of dashes) is quadratic — ≈ 0.9 s for 40 KB, and
 * the document cap allows 256 KB. This transform runs right before that one (after micromark, so no
 * syntax can change) and inserts RUN_BREAK (a noncharacter: neither a word character, whitespace nor
 * punctuation) after every MAX_AUTOLINK_RUN characters of such a run, so each scan stops within one piece.
 * No address or host name is that long (254 / 253 characters); a breaker in a URL path is absorbed by the
 * URL's path part. The breakers are removed with the sentinels after parsing. Returns whether it inserted
 * any.
 */
function breakLongRuns(root: MdastRoot): boolean {
  let inserted = false;
  const stack: MdastNodes[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) break;
    if (node.type === 'text') {
      if (node.value.length > MAX_AUTOLINK_RUN) {
        node.value = node.value.replace(LONG_RUN, (run) => {
          inserted = true;
          return run.replace(RUN_PIECE, (piece) => piece + RUN_BREAK);
        });
      }
    } else if ('children' in node) {
      for (const child of node.children) stack.push(child);
    }
  }
  return inserted;
}

// ── hast passes ──────────────────────────────────────────────────────────────────────────────────

/** Raw HTML → its literal text (a top-level HTML block becomes a paragraph). */
function rehypeRawToText() {
  return (tree: HastRoot): void => {
    const stack: (HastRoot | Element)[] = [tree];
    while (stack.length > 0) {
      const parent = stack.pop();
      if (!parent) break;
      const children = parent.children as HastRootContent[];
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child?.type === 'raw') {
          const text = { type: 'text' as const, value: child.value };
          children[i] =
            parent.type === 'root' ? { type: 'element', tagName: 'p', properties: {}, children: [text] } : text;
        } else if (child?.type === 'element') {
          stack.push(child);
        }
      }
    }
  };
}

/** Containers whose children are blocks: whitespace text between them renders nothing (and is invalid in tables). */
const BLOCK_CONTAINERS: ReadonlySet<string> = new Set([
  'ul',
  'ol',
  'table',
  'thead',
  'tbody',
  'tr',
  'blockquote',
  'section',
]);

const isWhitespaceText = (node: HastRootContent): boolean => node.type === 'text' && /^[ \t\n\r\f]*$/.test(node.value);

function classList(element: Element): string[] {
  const value = element.properties.className;
  return Array.isArray(value) ? value.map(String) : [];
}

interface PostState {
  readonly idPrefix: string;
  readonly codeTexts: string[];
  imageIndex: number;
  nodeCount: number;
}

/** `pre > code.language-x` → `pre[dataLanguage][dataCodeIndex]` with flat highlighted children. */
function finishCodeBlock(pre: Element, state: PostState): void {
  const code = pre.children.find((child): child is Element => child.type === 'element' && child.tagName === 'code');
  const language = fenceLanguage(
    code
      ? classList(code)
          .find((name) => name.startsWith('language-'))
          ?.slice('language-'.length)
      : undefined,
  );
  const text = code ? textContent(code) : textContent(pre);
  const index = state.codeTexts.length;
  state.codeTexts.push(text.replace(/\n$/, ''));
  pre.properties = language === undefined ? { dataCodeIndex: index } : { dataLanguage: language, dataCodeIndex: index };
  pre.children = segmentsToHast(highlightSegments(text, language));
}

function namespaceIds(element: Element, prefix: string): void {
  const { properties } = element;
  const id = properties.id;
  if (typeof id === 'string') properties.id = prefix + id;
  const href = properties.href;
  if (typeof href === 'string' && href.startsWith('#')) properties.href = `#${prefix}${href.slice(1)}`;
  const describedBy = properties.ariaDescribedBy;
  if (Array.isArray(describedBy)) properties.ariaDescribedBy = describedBy.map((token) => `${prefix}${token}`);
}

function finishElement(element: Element, state: PostState): void {
  switch (element.tagName) {
    case 'li':
      if (classList(element).includes('task-list-item')) element.properties['dataTaskItem'] = true;
      delete element.properties.className;
      break;
    case 'ul':
    case 'ol':
      if (classList(element).includes('contains-task-list')) element.properties['dataTaskList'] = true;
      delete element.properties.className;
      break;
    case 'input':
      element.properties = { checked: element.properties.checked === true };
      break;
    case 'img':
      element.properties['dataImageIndex'] = state.imageIndex++;
      break;
    case 'code':
      // Inline code (fenced code was unwrapped into `pre` above).
      delete element.properties.className;
      break;
    default:
      break;
  }
  namespaceIds(element, state.idPrefix);
}

/**
 * Adjacent text nodes merged into one: a reference that resolves to nothing (an unresolved footnote call,
 * a link reference past the definitions cap) renders as its own text node, which must not differ from the
 * same text parsed as text (a block rendered before its definition was known).
 */
function mergeTexts(children: HastRootContent[]): HastRootContent[] {
  if (!children.some((child, index) => child.type === 'text' && children[index - 1]?.type === 'text')) return children;
  const out: HastRootContent[] = [];
  for (const child of children) {
    const last = out[out.length - 1];
    if (child.type === 'text' && last?.type === 'text')
      out[out.length - 1] = { type: 'text', value: last.value + child.value };
    else out.push(child);
  }
  return out;
}

/** Post-sanitize structure pass + position stripping + node count (iterative). */
function finish(root: HastRoot, state: PostState): void {
  const stack: (HastRoot | Element)[] = [root];
  while (stack.length > 0) {
    const parent = stack.pop();
    if (!parent) break;
    delete parent.position;
    if (parent.type === 'element') {
      delete parent.data;
      if (parent.tagName === 'pre') finishCodeBlock(parent, state);
      finishElement(parent, state);
    }
    if (parent.type === 'root' || BLOCK_CONTAINERS.has(parent.tagName)) {
      parent.children = (parent.children as HastRootContent[]).filter((child) => !isWhitespaceText(child));
    }
    parent.children = mergeTexts(parent.children as HastRootContent[]);
    for (const child of parent.children) {
      state.nodeCount++;
      if (child.type === 'element') stack.push(child);
      else delete child.position;
    }
  }
}

// ── factory ──────────────────────────────────────────────────────────────────────────────────────

export function createPipeline(strings: MarkdownStrings): Pipeline {
  /** Parses in which breakLongRuns inserted breakers (their trees need restoring). */
  let brokenParses = 0;
  /** Registers breakLongRuns as an mdast transform ahead of remark-gfm's (transforms run in order). */
  function remarkBreakLongRuns(this: Processor): void {
    const data = this.data();
    const extensions = (data.fromMarkdownExtensions ??= []);
    extensions.push({
      transforms: [
        (tree: MdastRoot) => {
          if (breakLongRuns(tree)) brokenParses++;
        },
      ],
    });
  }
  /** TeX math syntax (`$…$`, `$$…$$`): read only with the math capability on. */
  function remarkMathSyntax(this: Processor): void {
    const data = this.data();
    (data.micromarkExtensions ??= []).push(mathSyntax());
    (data.fromMarkdownExtensions ??= []).push(mathFromMarkdown());
  }
  const base = unified().use(remarkParse).use(remarkBreakLongRuns).use(remarkGfm, { singleTilde: false });
  const parser = (CAPABILITIES.chat.math ? base.use(remarkMathSyntax) : base).freeze();
  const transformer = unified()
    .use(remarkRehype, {
      allowDangerousHtml: true,
      clobberPrefix: '',
      footnoteLabel: strings.footnoteLabel,
      footnoteBackLabel: (referenceIndex: number, rereferenceIndex: number) =>
        strings.footnoteBackLabel.replace('{n}', backrefNumber(referenceIndex + 1, rereferenceIndex)),
      footnoteBackContent: '',
      handlers: footnoteHandlers,
    })
    .use(rehypeRawToText)
    .use(rehypeSanitize, SANITIZE_SCHEMA)
    .freeze();

  return {
    parse(source) {
      const before = brokenParses;
      const root = parser.parse(source);
      capDepth(root);
      if (brokenParses !== before || hasSentinels(source)) restoreTree(root);
      return root;
    },
    render(root, idPrefix) {
      const hast = transformer.runSync(root);
      applyLinkPolicy(hast);
      dropMemoryMarkers(hast);
      if (CAPABILITIES.chat.math) applyMath(hast);
      if (CAPABILITIES.chat.citations) markCitations(hast);
      if (CAPABILITIES.messaging.enabled && CAPABILITIES.messaging.mentions) markMentions(hast);
      const state: PostState = { idPrefix, codeTexts: [], imageIndex: 0, nodeCount: 1 };
      finish(hast, state);
      return { hast, codeTexts: state.codeTexts, nodeCount: state.nodeCount };
    },
  };
}

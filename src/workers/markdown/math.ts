/**
 * TeX math (CAPABILITIES.chat.math), worker only: `$…$` and `$$…$$` are read by micromark-extension-math (they reach
 * hast as `code.language-math`, inline or inside a `pre`) and typeset by KaTeX as MathML ONLY.
 *
 * Why MathML only: KaTeX's HTML output positions glyphs with inline `style` attributes and needs katex.css and its
 * fonts; the CSP allows neither inline styles nor that stylesheet's data. MathML needs no CSS at all — the browser
 * lays it out (Chromium 109+, Firefox, Safari) — and has no style attributes to strip.
 *
 * Safety: KaTeX runs with `trust: false` (no \href, \url, \includegraphics, \htmlClass…), bounded `maxSize` and
 * `maxExpand`, and throws on errors (the formula then stays visible as its source, in inline code). Its output
 * is markup, so it is parsed here by a small, strict XML reader (KaTeX writes well-formed MathML with five escaped
 * entities) into hast, and copied through the MathML allowlist below: unknown tags become their text, unknown
 * attributes go, the `annotation` (the TeX source again) is dropped. Nothing here is user-controlled structure:
 * only KaTeX's own output can create these tags, after rehype-sanitize ran (the sanitize schema never allows them).
 * The main thread checks the same allowlist again (src/app/markdown/convert.ts).
 */
import type { Element, ElementContent, Properties, Root, RootContent } from 'hast';
import katex from 'katex';
import { MATH_PROPERTIES, isMathTag } from './schema.ts';

/** Longest TeX source typeset (longer formulas stay as their source). */
export const MAX_TEX_LENGTH = 4_000;
/** MathML nodes one formula may produce (a bound on the DOM a single formula adds). */
export const MAX_MATH_NODES = 3_000;

const KATEX_OPTIONS = {
  output: 'mathml',
  throwOnError: true,
  trust: false,
  strict: 'ignore',
  maxSize: 20,
  maxExpand: 300,
} as const;

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text: string): string | undefined {
  let failed = false as boolean;
  const out = text.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-z]{2,4});/g, (_, name: string) => {
    if (name.startsWith('#x')) return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    const named = ENTITIES[name];
    if (named === undefined) failed = true;
    return named ?? '';
  });
  return failed || out.includes('&') ? undefined : out;
}

const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z:-]+="[^"<]*")*)\s*(\/?)>/y;
const ATTRIBUTE = /\s+([a-zA-Z:-]+)="([^"<]*)"/g;

/** Strict reader for KaTeX's well-formed markup. Undefined on anything unexpected. */
export function parseMarkup(markup: string): Root | undefined {
  const root: Root = { type: 'root', children: [] };
  const stack: (Root | Element)[] = [root];
  let at = 0;
  while (at < markup.length) {
    const parent = stack[stack.length - 1];
    if (!parent) return undefined;
    if (markup[at] !== '<') {
      const end = markup.indexOf('<', at);
      const raw = markup.slice(at, end < 0 ? markup.length : end);
      const value = decodeEntities(raw);
      if (value === undefined) return undefined;
      (parent.children as RootContent[]).push({ type: 'text', value });
      at += raw.length;
      continue;
    }
    TAG.lastIndex = at;
    const match = TAG.exec(markup);
    if (!match) return undefined;
    at = TAG.lastIndex;
    const [, closing, tagName = '', attributes = '', selfClosing] = match;
    if (closing === '/') {
      if (parent.type !== 'element' || parent.tagName !== tagName || attributes !== '') return undefined;
      stack.pop();
      continue;
    }
    const properties: Properties = {};
    for (const [, name = '', rawValue = ''] of attributes.matchAll(ATTRIBUTE)) {
      const value = decodeEntities(rawValue);
      if (value === undefined) return undefined;
      properties[name] = value;
    }
    const element: Element = { type: 'element', tagName, properties, children: [] };
    (parent.children as RootContent[]).push(element);
    if (selfClosing !== '/') stack.push(element);
  }
  return stack.length === 1 ? root : undefined;
}

function findMath(root: Root): Element | undefined {
  const stack: (Root | Element)[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) break;
    if (node.type === 'element' && node.tagName === 'math') return node;
    for (const child of node.children) if (child.type === 'element') stack.push(child);
  }
  return undefined;
}

function textOf(node: Element): string {
  let text = '';
  const stack: ElementContent[] = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current?.type === 'text') text += current.value;
    else if (current?.type === 'element')
      for (let i = current.children.length - 1; i >= 0; i--) {
        const child = current.children[i];
        if (child) stack.push(child);
      }
  }
  return text;
}

/** Allowlist copy of KaTeX's `math` element; undefined when it is larger than MAX_MATH_NODES. */
function safeMath(source: Element, display: boolean): Element | undefined {
  let nodes = 0;
  const copy = (element: Element): Element | ElementContent | undefined => {
    nodes++;
    if (nodes > MAX_MATH_NODES) return undefined;
    if (!isMathTag(element.tagName)) return { type: 'text', value: textOf(element) };
    const properties: Properties = {};
    for (const name of MATH_PROPERTIES[element.tagName]) {
      const value = element.properties[name];
      if (typeof value === 'string' && value.length <= 64) properties[name] = value;
    }
    const out: Element = { type: 'element', tagName: element.tagName, properties, children: [] };
    for (const child of element.children) {
      if (child.type === 'text') out.children.push({ type: 'text', value: child.value });
      else if (child.type === 'element' && child.tagName !== 'annotation') {
        const next = copy(child);
        if (next === undefined) return undefined;
        out.children.push(next);
      }
    }
    return out;
  };
  const result = copy(source);
  if (result?.type !== 'element') return undefined;
  if (display) result.properties.display = 'block';
  else delete result.properties.display;
  return result;
}

/** The MathML for `tex`, or undefined when it cannot be typeset (it then stays visible as its source). */
export function typeset(tex: string, display: boolean): Element | undefined {
  if (tex.length === 0 || tex.length > MAX_TEX_LENGTH) return undefined;
  let markup: string;
  try {
    markup = katex.renderToString(tex, { ...KATEX_OPTIONS, displayMode: display });
  } catch {
    return undefined;
  }
  const tree = parseMarkup(markup);
  const math = tree ? findMath(tree) : undefined;
  return math ? safeMath(math, display) : undefined;
}

const isMathCode = (element: Element): boolean => {
  const value = element.properties.className;
  return element.tagName === 'code' && Array.isArray(value) && value.includes('language-math');
};

/**
 * Replaces math in sanitized hast: `pre > code.language-math` (a `$$` block) and inline `code.language-math` by
 * MathML. A formula KaTeX refuses stays as code: inline code (its class dropped), or a code block labelled "math".
 */
export function applyMath(root: Root): void {
  const stack: (Root | Element)[] = [root];
  while (stack.length > 0) {
    const parent = stack.pop();
    if (!parent) break;
    const children = parent.children as RootContent[];
    for (let index = 0; index < children.length; index++) {
      const child = children[index];
      if (child?.type !== 'element') continue;
      const code = child.tagName === 'pre' ? child.children.find((kid) => kid.type === 'element') : undefined;
      if (code?.type === 'element' && isMathCode(code)) {
        const math = typeset(textOf(code).replace(/\n$/, ''), true);
        if (math) children[index] = math;
        continue;
      }
      if (isMathCode(child)) {
        const math = typeset(textOf(child), false);
        if (math) children[index] = math;
        else delete child.properties.className;
        continue;
      }
      stack.push(child);
    }
  }
}

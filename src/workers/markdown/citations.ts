/**
 * Citation markers (CAPABILITIES.chat.citations), worker only: a bracketed number in running text — "[1]", up to
 * two digits — becomes `sup[dataCite=n]` holding the same text. The main thread draws it as the reply's n-th
 * source (a CitationChip, src/app/markdown/elements.tsx) when the reply has one, and as the plain text "[n]"
 * otherwise, so a document without sources reads exactly as before.
 *
 * Runs after sanitizing on trusted structure only (it adds `sup` elements with a number it parsed itself), and
 * never inside links, code, preformatted text or math. A "[1]" that is a link reference with a definition is a
 * link already (mdast resolved it), so it is left alone.
 */
import type { Element, ElementContent, Root, RootContent } from 'hast';

const MARKER = /\[([1-9][0-9]?)\]/g;
const HAS_MARKER = /\[[1-9][0-9]?\]/;

/** Containers whose text is never scanned. */
const SKIP: ReadonlySet<string> = new Set(['a', 'code', 'pre', 'math', 'sup']);

function splitText(value: string): ElementContent[] | undefined {
  if (!HAS_MARKER.test(value)) return undefined;
  const out: ElementContent[] = [];
  let at = 0;
  for (const match of value.matchAll(MARKER)) {
    const [marker, digits = ''] = match;
    if (match.index > at) out.push({ type: 'text', value: value.slice(at, match.index) });
    out.push({
      type: 'element',
      tagName: 'sup',
      properties: { dataCite: Number(digits) },
      children: [{ type: 'text', value: marker }],
    });
    at = match.index + marker.length;
  }
  if (at < value.length) out.push({ type: 'text', value: value.slice(at) });
  return out;
}

function joinTexts(children: RootContent[]): RootContent[] {
  const out: RootContent[] = [];
  for (const child of children) {
    const last = out.at(-1);
    if (child.type === 'text' && last?.type === 'text')
      out[out.length - 1] = { type: 'text', value: last.value + child.value };
    else out.push(child);
  }
  return out;
}

/** Marks "[n]" in text (see the module comment). In place. */
export function markCitations(root: Root): void {
  const stack: (Root | Element)[] = [root];
  while (stack.length > 0) {
    const parent = stack.pop();
    if (!parent) break;
    // An unresolved reference ("[1]" with no definition) reaches hast as several text nodes: join them first.
    const children = joinTexts(parent.children as RootContent[]);
    parent.children = children;
    for (let index = children.length - 1; index >= 0; index--) {
      const child = children[index];
      if (child?.type === 'text') {
        const parts = splitText(child.value);
        if (parts) children.splice(index, 1, ...parts);
      } else if (child?.type === 'element' && !SKIP.has(child.tagName)) {
        stack.push(child);
      }
    }
  }
}

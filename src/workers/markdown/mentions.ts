/**
 * Mentions (messenger mode with `CAPABILITIES.messaging.mentions`), worker only: an "@handle" in running text
 * becomes `span[dataMention=handle]` holding the same text. The main thread highlights it when the handle names a
 * participant of the conversation (MarkdownMentionsContext, src/app/markdown/elements.tsx) and leaves it plain text
 * otherwise, so "@types/node" in an answer or an e-mail address never looks like a person.
 *
 * The grammar is the composer's (findMentionQuery, packages/ui/src/Chat/MentionSuggest/mention.ts): the "@" starts the text
 * or follows a space or an opening bracket or quote, and the handle is letters, digits, "_", "-" and inner dots.
 * Runs after sanitizing on trusted structure only (it adds `span` elements around text it split itself), and never
 * inside links, code, preformatted text, math, citation markers or another span.
 */
import type { Element, ElementContent, Root, RootContent } from 'hast';

/** "@handle": group 1 is what precedes the "@" (kept as text), group 2 the handle. */
const MENTION = /(^|[\s([{"'“‘])@([\p{L}\p{N}_](?:[\p{L}\p{N}_.-]*[\p{L}\p{N}_])?)/gu;
const HAS_AT = /@[\p{L}\p{N}_]/u;

/** Containers whose text is never scanned. */
const SKIP: ReadonlySet<string> = new Set(['a', 'code', 'pre', 'math', 'sup', 'span']);

function splitText(value: string): ElementContent[] | undefined {
  if (!HAS_AT.test(value)) return undefined;
  const out: ElementContent[] = [];
  let at = 0;
  for (const match of value.matchAll(MENTION)) {
    const [whole, before = '', handle = ''] = match;
    const start = match.index + before.length;
    if (start > at) out.push({ type: 'text', value: value.slice(at, start) });
    out.push({
      type: 'element',
      tagName: 'span',
      properties: { dataMention: handle.toLocaleLowerCase() },
      children: [{ type: 'text', value: `@${handle}` }],
    });
    at = match.index + whole.length;
  }
  if (out.length === 0) return undefined;
  if (at < value.length) out.push({ type: 'text', value: value.slice(at) });
  return out;
}

/** Marks "@handle" in text (see the module comment). In place. */
export function markMentions(root: Root): void {
  const stack: (Root | Element)[] = [root];
  while (stack.length > 0) {
    const parent = stack.pop();
    if (!parent) break;
    const children = parent.children as RootContent[];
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

/**
 * Syntax highlighting: lowlight (highlight.js 11.12 grammars, the 37-language `common` set, bundled
 * statically into the worker) with every `hljs-*` scope mapped onto our own `syn-*` vocabulary
 * (brand/syntax-scopes.ts), so themes never depend on the highlighter's class names.
 *
 * Output is FLAT: a list of `text` and `span.syn-<scope>` nodes. Styling is color only and the innermost
 * scope's color wins anyway, so nesting carries no information; flattening shrinks the tree that crosses
 * postMessage and lets a highlighted fence be cut into line chunks without re-opening spans.
 */
import type { Element, ElementContent, Root as HastRoot, Text } from 'hast';
import { common, createLowlight } from 'lowlight';
// eslint-disable-next-line local/no-path-imports -- brand-independent scope vocabulary (BRAND_FILE swaps only brand.config.ts, and '#brand' does not expose it); no '#brand/syntax' alias exists yet.
import { HLJS_TO_SYNTAX, syntaxClass, type SyntaxScope } from '../../../brand/syntax-scopes.ts';

/** Fences longer than this render unhighlighted (bounded worker time per fence). */
export const MAX_HIGHLIGHT_CHARS = 100_000;

type Lowlight = ReturnType<typeof createLowlight>;

let instance: Lowlight | undefined;

/** Created on first use: module evaluation stays free of side effects (tree-shaking, fast worker start). */
function lowlight(): Lowlight {
  instance ??= createLowlight(common);
  return instance;
}

export function listGrammars(): readonly string[] {
  return lowlight().listLanguages();
}

/** One run of code text with the scope that colors it (none = default code color). */
export interface Segment {
  readonly text: string;
  readonly scope: SyntaxScope | undefined;
}

function scopeOf(node: Element, inherited: SyntaxScope | undefined): SyntaxScope | undefined {
  const classes = node.properties.className;
  const first = Array.isArray(classes) ? classes[0] : undefined;
  if (typeof first !== 'string' || !first.startsWith('hljs-')) return inherited;
  return HLJS_TO_SYNTAX[first.slice('hljs-'.length)] ?? inherited;
}

/** Flattens lowlight output into segments (iteratively: highlighter trees are shallow, but be safe). */
function flatten(root: HastRoot): Segment[] {
  const segments: Segment[] = [];
  const stack: { readonly node: HastRoot['children'][number]; readonly scope: SyntaxScope | undefined }[] = [];
  for (let i = root.children.length - 1; i >= 0; i--) {
    const child = root.children[i];
    if (child) stack.push({ node: child, scope: undefined });
  }
  while (stack.length > 0) {
    const entry = stack.pop();
    if (!entry) break;
    const { node, scope } = entry;
    if (node.type === 'text') {
      pushSegment(segments, node.value, scope);
    } else if (node.type === 'element') {
      const inner = scopeOf(node, scope);
      for (let i = node.children.length - 1; i >= 0; i--) {
        const child = node.children[i];
        if (child) stack.push({ node: child, scope: inner });
      }
    }
  }
  return segments;
}

function pushSegment(segments: Segment[], text: string, scope: SyntaxScope | undefined): void {
  if (text === '') return;
  const last = segments[segments.length - 1];
  if (last !== undefined && last.scope === scope) {
    segments[segments.length - 1] = { text: last.text + text, scope };
    return;
  }
  segments.push({ text, scope });
}

/**
 * Highlights `code` as `language` when that grammar is bundled and the code is not oversized; otherwise
 * one plain segment. Never auto-detects (cost and ReDoS exposure scale with the number of grammars tried).
 */
export function highlightSegments(code: string, language: string | undefined): Segment[] {
  if (code === '') return [];
  if (language === undefined || code.length > MAX_HIGHLIGHT_CHARS || !lowlight().registered(language)) {
    return [{ text: code, scope: undefined }];
  }
  return flatten(lowlight().highlight(language, code));
}

/** Segments → hast children (`span.syn-*` for scoped runs, bare text otherwise). */
export function segmentsToHast(segments: readonly Segment[]): ElementContent[] {
  return segments.map((segment): Element | Text =>
    segment.scope === undefined
      ? { type: 'text', value: segment.text }
      : {
          type: 'element',
          tagName: 'span',
          properties: { className: [syntaxClass(segment.scope)] },
          children: [{ type: 'text', value: segment.text }],
        },
  );
}

/**
 * Cuts segments into chunks of `linesPerChunk` lines each (a line includes its trailing '\n'); the text of
 * chunk k is exactly lines [k·n, (k+1)·n) of the input. Always returns at least one (possibly empty) chunk.
 */
export function splitSegmentsByLines(segments: readonly Segment[], linesPerChunk: number): Segment[][] {
  const chunks: Segment[][] = [[]];
  let lines = 0;
  for (const segment of segments) {
    let rest = segment.text;
    while (rest !== '') {
      const newline = rest.indexOf('\n');
      const piece = newline === -1 ? rest : rest.slice(0, newline + 1);
      rest = newline === -1 ? '' : rest.slice(newline + 1);
      let current = chunks[chunks.length - 1];
      if (!current) {
        current = [];
        chunks.push(current);
      }
      pushSegment(current, piece, segment.scope);
      if (newline !== -1) {
        lines++;
        if (lines === linesPerChunk) {
          lines = 0;
          chunks.push([]);
        }
      }
    }
  }
  // A trailing empty chunk only exists because the last line closed a full chunk.
  if (chunks.length > 1 && chunks[chunks.length - 1]?.length === 0) chunks.pop();
  return chunks;
}

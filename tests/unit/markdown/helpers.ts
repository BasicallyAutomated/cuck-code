/** Shared fixtures for the markdown pipeline tests (unit project). */
import type { Element, ElementContent, Root } from 'hast';
import { expect } from 'vitest';
import { idPrefixFor, renderDocumentSync, type BuiltBlock } from '../../../src/workers/markdown/blocks.ts';
import { createPipeline } from '../../../src/workers/markdown/pipeline.ts';
import type {
  HastBlock,
  MarkdownStrings,
  StreamFinalEvent,
  StreamPatchEvent,
} from '../../../src/workers/markdown/protocol.ts';

export const STRINGS: MarkdownStrings = { footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back to reference {n}' };

export const pipeline = createPipeline(STRINGS);

/** One-shot render of a whole document (the oracle for the incremental paths). */
export function renderOnce(markdown: string, key = 'doc'): readonly BuiltBlock[] {
  return renderDocumentSync(pipeline, markdown, idPrefixFor(key)).blocks;
}

export function* elements(node: Root | ElementContent): Generator<Element> {
  const stack: (Root | ElementContent)[] = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) break;
    if (current.type === 'element') yield current;
    if (current.type === 'element' || current.type === 'root') {
      // Reverse push: elements come out in document order.
      for (let i = current.children.length - 1; i >= 0; i--) {
        const child = current.children[i];
        if (child && child.type !== 'doctype') stack.push(child);
      }
    }
  }
}

export function allElements(blocks: readonly HastBlock[]): Element[] {
  return blocks.flatMap((block) => [...elements(block.hast)]);
}

export function textOf(node: Root | ElementContent): string {
  if (node.type === 'text') return node.value;
  if (node.type === 'element' || node.type === 'root') {
    return node.children.map((child) => (child.type === 'doctype' ? '' : textOf(child))).join('');
  }
  return '';
}

export const blocksText = (blocks: readonly HastBlock[]): string =>
  blocks.map((block) => textOf(block.hast)).join('\n');

/** Maximum element nesting depth of a tree. */
export function depthOf(root: Root): number {
  let max = 0;
  const stack: { readonly node: Root | ElementContent; readonly depth: number }[] = [{ node: root, depth: 0 }];
  while (stack.length > 0) {
    const entry = stack.pop();
    if (!entry) break;
    max = Math.max(max, entry.depth);
    const { node } = entry;
    if (node.type === 'element' || node.type === 'root') {
      for (const child of node.children)
        if (child.type !== 'doctype') stack.push({ node: child, depth: entry.depth + 1 });
    }
  }
  return max;
}

export function nodeCount(root: Root): number {
  let count = 0;
  const stack: (Root | ElementContent)[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) break;
    count++;
    if (node.type === 'element' || node.type === 'root') {
      for (const child of node.children) if (child.type !== 'doctype') stack.push(child);
    }
  }
  return count;
}

/**
 * What the main thread holds while a stream is applied: stable blocks by ordinal plus the tail. Checks
 * the protocol invariants on every patch (monotonic rev, each (ordinal, hash) promoted at most once).
 */
export class MainModel {
  readonly stable = new Map<number, HastBlock>();
  tail: HastBlock | null = null;
  section: HastBlock | null = null;
  /** Patches that carried the footnote section (it is sent only when it changes). */
  sectionPatches = 0;
  text = '';
  rev = 0;
  patches = 0;
  readonly promoted = new Set<string>();
  readonly reemitted: { readonly before: HastBlock; readonly after: HastBlock }[] = [];
  final: StreamFinalEvent | null = null;

  patch(event: StreamPatchEvent): void {
    expect(event.rev).toBeGreaterThan(this.rev);
    this.rev = event.rev;
    this.patches++;
    for (const block of event.promoted) {
      const id = `${String(block.ordinal)}:${block.hash}`;
      expect(this.promoted.has(id), `block ${id} promoted twice`).toBe(false);
      this.promoted.add(id);
      const before = this.stable.get(block.ordinal);
      if (before) this.reemitted.push({ before, after: block });
      this.stable.set(block.ordinal, block);
    }
    this.tail = event.tail;
    if (event.section !== undefined) {
      this.section = event.section;
      this.sectionPatches++;
    }
    if (this.section && this.tail) expect(this.section.ordinal).toBe(this.tail.ordinal + 1);
    this.text += event.textDelta;
  }

  finish(event: StreamFinalEvent): HastBlock[] {
    this.final = event;
    if (this.tail) this.stable.set(this.tail.ordinal, this.tail);
    if (this.section) this.stable.set(this.section.ordinal, this.section);
    for (const block of event.changed) this.stable.set(block.ordinal, block);
    const blocks: HastBlock[] = [];
    for (let ordinal = 0; ordinal < event.blockCount; ordinal++) {
      const block = this.stable.get(ordinal);
      expect(block, `final block ${String(ordinal)} missing`).toBeDefined();
      if (block) blocks.push(block);
    }
    return blocks;
  }
}

/** Structural identity of rendered blocks (ordinal, hash, hast, code). */
export const comparable = (blocks: readonly HastBlock[]): unknown =>
  blocks.map((block) => ({ ordinal: block.ordinal, hash: block.hash, hast: block.hast, codeTexts: block.codeTexts }));

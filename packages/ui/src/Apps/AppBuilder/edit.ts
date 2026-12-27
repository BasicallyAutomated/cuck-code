/**
 * The builder's document edits: pure functions over a block app's tree (find a block and its path, insert, replace,
 * remove, move, duplicate), each returning a new document. Paths are the validator's (`blocks[2].tabs[0].children[1]`),
 * so an issue finds its block. Unit-tested on their own.
 */
import type { AppBlock, AppBlockType, AppTab, BlockAppDocument } from '../../contract/app-contract.generated.ts';

/** Each block's path in the document, by block id, depth first. */
export function blockPaths(document: BlockAppDocument): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  const visit = (blocks: readonly AppBlock[], prefix: string): void => {
    blocks.forEach((block, index) => {
      const path = `${prefix}[${String(index)}]`;
      out.set(block.id, path);
      if (block.type === 'tabs') {
        block.tabs.forEach((tab, tabIndex) => {
          visit(tab.children, `${path}.tabs[${String(tabIndex)}].children`);
        });
      } else if ('children' in block) {
        visit(block.children, `${path}.children`);
      }
    });
  };
  visit(document.blocks, 'blocks');
  return out;
}

/** The block an issue path is about: the deepest block whose path starts it. */
export function blockAtPath(document: BlockAppDocument, issuePath: string): string | null {
  let best: { id: string; length: number } | null = null;
  for (const [id, path] of blockPaths(document)) {
    const within = issuePath === path || issuePath.startsWith(`${path}.`) || issuePath.startsWith(`${path}[`);
    if (within && (best === null || path.length > best.length)) best = { id, length: path.length };
  }
  return best?.id ?? null;
}

/** Every block id of the tree. */
export function blockIds(document: BlockAppDocument): ReadonlySet<string> {
  return new Set(blockPaths(document).keys());
}

/** A block by id, if the tree has it. */
export function findBlock(document: BlockAppDocument, id: string): AppBlock | null {
  let found: AppBlock | null = null;
  mapTree(document.blocks, (block) => {
    if (block.id === id) found = block;
    return block;
  });
  return found;
}

/** An id no block uses yet: `<type>-<n>`. */
export function freshBlockId(
  document: BlockAppDocument,
  type: AppBlockType,
  taken: ReadonlySet<string> = blockIds(document),
): string {
  let n = 1;
  while (taken.has(`${type}-${String(n)}`)) n += 1;
  return `${type}-${String(n)}`;
}

/** Applies `change` to every block's sibling list (the top, each container's children, each tab's), bottom up. */
function mapLists(
  blocks: readonly AppBlock[],
  change: (list: readonly AppBlock[]) => readonly AppBlock[],
): readonly AppBlock[] {
  const inner = blocks.map((block): AppBlock => {
    if (block.type === 'tabs') {
      return {
        ...block,
        tabs: block.tabs.map((tab): AppTab => ({ ...tab, children: mapLists(tab.children, change) })),
      };
    }
    if ('children' in block) return { ...block, children: mapLists(block.children, change) };
    return block;
  });
  return change(inner);
}

/** Applies `change` to every block, children first. */
function mapTree(blocks: readonly AppBlock[], change: (block: AppBlock) => AppBlock): readonly AppBlock[] {
  return blocks.map((block) => {
    if (block.type === 'tabs') {
      return change({
        ...block,
        tabs: block.tabs.map((tab): AppTab => ({ ...tab, children: mapTree(tab.children, change) })),
      });
    }
    if ('children' in block) return change({ ...block, children: mapTree(block.children, change) });
    return change(block);
  });
}

const withBlocks = (document: BlockAppDocument, blocks: readonly AppBlock[]): BlockAppDocument => ({
  ...document,
  blocks,
});

/** The block `id` replaced by `next` (its children as `next` has them). */
export function replaceBlock(document: BlockAppDocument, id: string, next: AppBlock): BlockAppDocument {
  return withBlocks(
    document,
    mapLists(document.blocks, (list) => list.map((block) => (block.id === id ? next : block))),
  );
}

/** Without the block `id` (and what it holds). */
export function removeBlock(document: BlockAppDocument, id: string): BlockAppDocument {
  return withBlocks(
    document,
    mapLists(document.blocks, (list) => list.filter((block) => block.id !== id)),
  );
}

/** The block moved one place up (-1) or down (1) among its siblings; unchanged at an end. */
export function moveBlock(document: BlockAppDocument, id: string, direction: -1 | 1): BlockAppDocument {
  return withBlocks(
    document,
    mapLists(document.blocks, (list) => {
      const at = list.findIndex((block) => block.id === id);
      const to = at + direction;
      if (at < 0 || to < 0 || to >= list.length) return list;
      const next = [...list];
      const [moved] = next.splice(at, 1);
      if (moved !== undefined) next.splice(to, 0, moved);
      return next;
    }),
  );
}

/** Where a new block goes: after `afterId` among its siblings, inside the container `intoId`, or at the end. */
export interface InsertTarget {
  readonly afterId?: string | null;
  readonly intoId?: string | null;
}

/** The document with `block` added at `target`. */
export function insertBlock(document: BlockAppDocument, block: AppBlock, target: InsertTarget = {}): BlockAppDocument {
  const { afterId = null, intoId = null } = target;
  if (intoId !== null) {
    return withBlocks(
      document,
      mapTree(document.blocks, (candidate) => {
        if (candidate.id !== intoId) return candidate;
        if (candidate.type === 'tabs') {
          const [first, ...rest] = candidate.tabs;
          return first === undefined
            ? candidate
            : { ...candidate, tabs: [{ ...first, children: [...first.children, block] }, ...rest] };
        }
        return 'children' in candidate ? { ...candidate, children: [...candidate.children, block] } : candidate;
      }),
    );
  }
  if (afterId !== null && findBlock(document, afterId) !== null) {
    return withBlocks(
      document,
      mapLists(document.blocks, (list) => {
        const at = list.findIndex((candidate) => candidate.id === afterId);
        return at < 0 ? list : [...list.slice(0, at + 1), block, ...list.slice(at + 1)];
      }),
    );
  }
  return withBlocks(document, [...document.blocks, block]);
}

/** A copy of the block `id` right after it, with fresh ids for it and everything inside. */
export function duplicateBlock(
  document: BlockAppDocument,
  id: string,
): { document: BlockAppDocument; copyId: string | null } {
  const original = findBlock(document, id);
  if (original === null) return { document, copyId: null };
  const taken = new Set(blockIds(document));
  const rename = (block: AppBlock): AppBlock => {
    const fresh = freshBlockId(document, block.type, taken);
    taken.add(fresh);
    if (block.type === 'tabs') {
      return {
        ...block,
        id: fresh,
        tabs: block.tabs.map((tab, index) => ({
          ...tab,
          id: `${fresh}-tab-${String(index + 1)}`,
          children: tab.children.map(rename),
        })),
      };
    }
    if ('children' in block) return { ...block, id: fresh, children: block.children.map(rename) };
    return { ...block, id: fresh };
  };
  const copy = rename(original);
  return { document: insertBlock(document, copy, { afterId: id }), copyId: copy.id };
}

/** Whether a block holds others (a new block may go inside it). */
export const isContainer = (block: AppBlock): boolean => block.type === 'tabs' || 'children' in block;

/** The block with the property `name` set to `value`, or without it when `value` is undefined. */
export function withProperty(block: AppBlock, name: string, value: unknown): AppBlock {
  const rest = Object.fromEntries(Object.entries(block).filter(([key]) => key !== name));
  return (value === undefined ? rest : { ...rest, [name]: value }) as unknown as AppBlock;
}

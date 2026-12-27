import { describe, expect, it } from 'vitest';
import { NO_TYPEAHEAD, TYPEAHEAD_MS, treeKeyAction, type TreeKeyEntry, type TreeKeyInput } from './tree-keys.ts';

interface Node {
  readonly id: string;
  readonly children?: readonly Node[];
}

const leaf = (id: string): Node => ({ id });
const alpha: Node = { id: 'alpha', children: [leaf('apple'), leaf('avocado')] };
const beta: Node = { id: 'beta', children: [] };
const ROOTS: readonly Node[] = [alpha, beta, leaf('cherry')];

/** The visible entries with `alpha` open. */
const VISIBLE: readonly TreeKeyEntry<Node>[] = [
  { node: alpha, parent: null, siblings: ROOTS },
  { node: leaf('apple'), parent: alpha, siblings: alpha.children ?? [] },
  { node: leaf('avocado'), parent: alpha, siblings: alpha.children ?? [] },
  { node: beta, parent: null, siblings: ROOTS },
  { node: ROOTS[2] ?? leaf('cherry'), parent: null, siblings: ROOTS },
];

function press(key: string, index: number, extra: Partial<TreeKeyInput<Node>> = {}) {
  return treeKeyAction<Node>({
    key,
    modified: false,
    timeStamp: 1000,
    rtl: false,
    index,
    visible: VISIBLE,
    isParent: (node) => node.children !== undefined,
    isOpen: (node) => node.id === 'alpha',
    firstChild: (node) => node.children?.[0],
    labelOf: (node) => node.id,
    typeahead: NO_TYPEAHEAD,
    ...extra,
  });
}

const focusedId = (result: ReturnType<typeof press>): string | null =>
  result.action?.kind === 'focus' ? result.action.node.id : null;

describe('treeKeyAction', () => {
  it('moves down, up, home and end over the visible items', () => {
    expect(focusedId(press('ArrowDown', 0))).toBe('apple');
    expect(focusedId(press('ArrowUp', 3))).toBe('avocado');
    expect(focusedId(press('Home', 4))).toBe('alpha');
    expect(focusedId(press('End', 0))).toBe('cherry');
    expect(press('ArrowDown', 4).action).toEqual({ kind: 'none' });
  });

  it('pages only when the tree says how far, clamped to the ends', () => {
    expect(press('PageDown', 0).action).toBeNull();
    expect(focusedId(press('PageDown', 0, { page: 3 }))).toBe('beta');
    expect(focusedId(press('PageDown', 3, { page: 3 }))).toBe('cherry');
    expect(focusedId(press('PageUp', 1, { page: 3 }))).toBe('alpha');
  });

  it('Right opens a closed parent and enters an open one; Left closes an open parent or goes to the parent', () => {
    expect(press('ArrowRight', 3).action).toEqual({ kind: 'toggle', node: beta, open: true });
    expect(focusedId(press('ArrowRight', 0))).toBe('apple');
    expect(press('ArrowRight', 4).action).toEqual({ kind: 'none' });
    expect(press('ArrowLeft', 0).action).toEqual({ kind: 'toggle', node: alpha, open: false });
    expect(focusedId(press('ArrowLeft', 2))).toBe('alpha');
  });

  it('mirrors Right and Left in right-to-left text', () => {
    expect(focusedId(press('ArrowLeft', 0, { rtl: true }))).toBe('apple');
    expect(press('ArrowRight', 0, { rtl: true }).action).toEqual({ kind: 'toggle', node: alpha, open: false });
  });

  it('selects with Enter and Space, and `*` expands the sibling parents', () => {
    expect(press('Enter', 4).action).toEqual({ kind: 'select', node: VISIBLE[4]?.node });
    expect(press(' ', 1).action).toEqual({ kind: 'select', node: VISIBLE[1]?.node });
    expect(press('*', 4).action).toEqual({ kind: 'expandAll', nodes: [alpha, beta] });
  });

  it('typeahead cycles on one letter and refines on several typed quickly', () => {
    const first = press('a', 0);
    expect(focusedId(first)).toBe('apple');
    expect(first.typeahead).toEqual({ text: 'a', at: 1000 });
    const refined = press('v', 1, { typeahead: first.typeahead, timeStamp: 1000 + TYPEAHEAD_MS - 1 });
    expect(focusedId(refined)).toBe('avocado');
    const late = press('c', 1, { typeahead: first.typeahead, timeStamp: 1000 + TYPEAHEAD_MS });
    expect(late.typeahead.text).toBe('c');
    expect(focusedId(late)).toBe('cherry');
  });

  it('leaves other keys and modified letters to the page, and any non-letter ends a typeahead', () => {
    expect(press('Tab', 0).action).toBeNull();
    expect(press('a', 0, { modified: true }).action).toBeNull();
    expect(press('ArrowDown', 0, { typeahead: { text: 'ap', at: 999 } }).typeahead).toEqual(NO_TYPEAHEAD);
  });
});

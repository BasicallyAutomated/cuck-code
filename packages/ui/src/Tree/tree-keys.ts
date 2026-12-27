/**
 * The APG tree view's keyboard model, shared by Tree (nested, every item rendered) and VirtualTree (flat, virtualized):
 * a pure function from a key press on the focused item to what the tree should do.
 *  - Down/Up: next/previous visible item; Home/End: first/last visible item; PageDown/PageUp (when the tree passes
 *    `page`): that many items on;
 *  - Right: expands a closed parent, or moves into an open one; Left: closes an open parent, or moves to the parent
 *    (both mirrored in right-to-left text);
 *  - `*`: expands every sibling of the focused item; typing letters jumps to the next visible item starting with
 *    them (letters typed within half a second add up; a repeated single letter cycles through the matches);
 *  - Enter/Space: selects.
 * The owner performs the action (moving focus, toggling, selecting) and calls `preventDefault` whenever an action
 * came back (`null`: the key is not the tree's).
 */

/** Letters typed within this window form one typeahead search. */
export const TYPEAHEAD_MS = 500;

/** One visible item: the node, its parent (null at the top) and its siblings (its own level, itself included). */
export interface TreeKeyEntry<N> {
  readonly node: N;
  readonly parent: N | null;
  readonly siblings: readonly N[];
}

export interface TypeaheadState {
  readonly text: string;
  readonly at: number;
}

export const NO_TYPEAHEAD: TypeaheadState = { text: '', at: 0 };

export type TreeKeyAction<N> =
  | { readonly kind: 'focus'; readonly node: N }
  | { readonly kind: 'toggle'; readonly node: N; readonly open: boolean }
  | { readonly kind: 'expandAll'; readonly nodes: readonly N[] }
  | { readonly kind: 'select'; readonly node: N }
  /** The key is the tree's, but there is nothing to do (Down on the last item). */
  | { readonly kind: 'none' };

export interface TreeKeyInput<N> {
  readonly key: string;
  /** Ctrl, Meta or Alt held: letters are not typeahead. */
  readonly modified: boolean;
  readonly timeStamp: number;
  readonly rtl: boolean;
  /** The focused item's place in `visible`. */
  readonly index: number;
  readonly visible: readonly TreeKeyEntry<N>[];
  readonly isParent: (node: N) => boolean;
  readonly isOpen: (node: N) => boolean;
  /** A parent's first child, when it has one to move into. */
  readonly firstChild: (node: N) => N | undefined;
  readonly labelOf: (node: N) => string;
  readonly typeahead: TypeaheadState;
  /** Items per PageUp/PageDown; absent: those keys are not handled. */
  readonly page?: number;
}

export interface TreeKeyResult<N> {
  /** Null: not a tree key (do not prevent its default). */
  readonly action: TreeKeyAction<N> | null;
  readonly typeahead: TypeaheadState;
}

const focusOn = <N>(node: N | undefined): TreeKeyAction<N> =>
  node === undefined ? { kind: 'none' } : { kind: 'focus', node };

export function treeKeyAction<N>(input: TreeKeyInput<N>): TreeKeyResult<N> {
  const { key, visible, index, isParent, isOpen, rtl } = input;
  const entry = visible[index];
  // Any key but a letter ends a typeahead search.
  const typeahead = key.length !== 1 || key === ' ' || key === '*' ? NO_TYPEAHEAD : input.typeahead;
  if (entry === undefined) return { action: null, typeahead };
  const { node } = entry;
  const inward = rtl ? 'ArrowLeft' : 'ArrowRight';
  const outward = rtl ? 'ArrowRight' : 'ArrowLeft';
  const at = (target: number): TreeKeyAction<N> =>
    focusOn(visible[Math.max(0, Math.min(visible.length - 1, target))]?.node);
  const result = (action: TreeKeyAction<N> | null): TreeKeyResult<N> => ({ action, typeahead });
  switch (key) {
    case 'ArrowDown':
      return result(focusOn(visible[index + 1]?.node));
    case 'ArrowUp':
      return result(focusOn(visible[index - 1]?.node));
    case 'Home':
      return result(focusOn(visible[0]?.node));
    case 'End':
      return result(focusOn(visible.at(-1)?.node));
    case 'PageDown':
      return result(input.page === undefined ? null : at(index + input.page));
    case 'PageUp':
      return result(input.page === undefined ? null : at(index - input.page));
    case inward:
      if (!isParent(node)) return result({ kind: 'none' });
      return result(isOpen(node) ? focusOn(input.firstChild(node)) : { kind: 'toggle', node, open: true });
    case outward:
      if (isParent(node) && isOpen(node)) return result({ kind: 'toggle', node, open: false });
      return result(focusOn(entry.parent ?? undefined));
    case 'Enter':
    case ' ':
      return result({ kind: 'select', node });
    case '*':
      return result({ kind: 'expandAll', nodes: entry.siblings.filter(isParent) });
    default: {
      if (key.length !== 1 || input.modified) return result(null);
      const recent = input.timeStamp - input.typeahead.at < TYPEAHEAD_MS;
      const text = (recent ? input.typeahead.text : '') + key.toLocaleLowerCase();
      // A repeated single letter cycles through the matches; a longer prefix refines from the current item.
      const from = text.length === 1 ? index + 1 : index;
      const ordered = [...visible.slice(from), ...visible.slice(0, from)];
      const match = ordered.find((candidate) => input.labelOf(candidate.node).toLocaleLowerCase().startsWith(text));
      return { action: focusOn(match?.node), typeahead: { text, at: input.timeStamp } };
    }
  }
}

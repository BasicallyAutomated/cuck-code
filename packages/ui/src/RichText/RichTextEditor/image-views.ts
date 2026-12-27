/**
 * The image node views on screen (the editor's `image` nodes): ProseMirror gets a plain `span`, not editable inside,
 * and ./node-views.tsx draws each picture into its span through a React portal. A tiny external store the editor
 * component subscribes to.
 */
import type { NodeViewRenderer } from '@tiptap/core';
import styles from './RichTextEditor.module.css';

export interface ImageEntry {
  readonly key: number;
  readonly dom: HTMLElement;
  readonly src: string;
  readonly alt: string;
}

/** The image views on screen, for the portals. */
export class ImageViewStore {
  #entries: readonly ImageEntry[] = [];
  #listeners = new Set<() => void>();
  #next = 0;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly snapshot = (): readonly ImageEntry[] => this.#entries;

  #set(entries: readonly ImageEntry[]): void {
    this.#entries = entries;
    for (const listener of this.#listeners) listener();
  }

  /** The node view factory for the `image` node. */
  readonly nodeView: NodeViewRenderer = ({ node }) => {
    const key = this.#next++;
    const dom = document.createElement('span');
    dom.className = styles['image'] ?? '';
    dom.contentEditable = 'false';
    dom.setAttribute('data-image', '');
    const attrs = (current: typeof node) => ({
      src: String(current.attrs['src'] ?? ''),
      alt: String(current.attrs['alt'] ?? ''),
    });
    this.#set([...this.#entries, { key, dom, ...attrs(node) }]);
    return {
      dom,
      update: (updated) => {
        if (updated.type !== node.type) return false;
        this.#set(this.#entries.map((entry) => (entry.key === key ? { ...entry, ...attrs(updated) } : entry)));
        return true;
      },
      selectNode: () => {
        dom.setAttribute('data-selected', '');
      },
      deselectNode: () => {
        dom.removeAttribute('data-selected');
      },
      // The portal's own DOM changes are React's, never document edits.
      ignoreMutation: () => true,
      // Its button is the person's, not the editor's (no node selection on a press of Load image).
      stopEvent: (event) => event.target instanceof Element && event.target.closest('button') !== null,
      destroy: () => {
        this.#set(this.#entries.filter((entry) => entry.key !== key));
      },
    };
  };
}

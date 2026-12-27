/**
 * Elements picked in the live preview (right-click → "Reference in chat", or pick mode), waiting to go with the next
 * message: shown as chips over the composer, appended to the message as a block the agent reads, then cleared. One
 * list per project, in memory (a reload forgets them).
 */
import { useSyncExternalStore } from 'react';

export interface PreviewReference {
  /** A local id (the chip's key). */
  readonly id: string;
  /** The page, relative to the project (`index.html`, `docs/a.html#x`). */
  readonly page: string;
  readonly selector: string;
  readonly tag: string;
  readonly text: string;
  /** The element's HTML, cut at 800 characters. */
  readonly html: string;
  readonly rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly viewport: { readonly width: number; readonly height: number };
}

const lists = new Map<string, readonly PreviewReference[]>();
const listeners = new Map<string, Set<() => void>>();
const EMPTY: readonly PreviewReference[] = [];
/** The fence's info string: the element's HTML is highlighted as HTML. */
const FENCE_LANGUAGE = 'html';
/** At most this many wait at once (the oldest leaves). */
export const MAX_PREVIEW_REFERENCES = 8;

function notify(projectId: string): void {
  for (const listener of listeners.get(projectId) ?? []) listener();
}

export const previewRefs = {
  list: (projectId: string): readonly PreviewReference[] => lists.get(projectId) ?? EMPTY,
  add(projectId: string, reference: PreviewReference): void {
    const current = (lists.get(projectId) ?? EMPTY).filter(
      (item) => !(item.page === reference.page && item.selector === reference.selector),
    );
    lists.set(projectId, [...current, reference].slice(-MAX_PREVIEW_REFERENCES));
    notify(projectId);
  },
  remove(projectId: string, id: string): void {
    lists.set(
      projectId,
      (lists.get(projectId) ?? EMPTY).filter((item) => item.id !== id),
    );
    notify(projectId);
  },
  clear(projectId: string): void {
    if (!lists.has(projectId)) return;
    lists.delete(projectId);
    notify(projectId);
  },
  subscribe(projectId: string, listener: () => void): () => void {
    let set = listeners.get(projectId);
    if (set === undefined) {
      set = new Set();
      listeners.set(projectId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  },
};

/** The project's waiting references (re-renders on change); an empty list without a project. */
export function usePreviewRefs(projectId: string | null): readonly PreviewReference[] {
  return useSyncExternalStore(
    (listener) => (projectId === null ? () => undefined : previewRefs.subscribe(projectId, listener)),
    () => (projectId === null ? EMPTY : previewRefs.list(projectId)),
  );
}

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const textOf = (value: unknown, max: number): string | null => (typeof value === 'string' ? value.slice(0, max) : null);
const countOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;

/** A reference the preview's page sent, checked field by field (the page is untrusted); null when anything is off. */
export function parseReference(value: unknown, id: string): PreviewReference | null {
  if (!isRecord(value) || !isRecord(value['rect']) || !isRecord(value['viewport'])) return null;
  const page = textOf(value['page'], 500);
  const selector = textOf(value['selector'], 1000);
  const tag = textOf(value['tag'], 40);
  const body = textOf(value['text'], 400);
  const html = textOf(value['html'], 1200);
  const rect = value['rect'];
  const view = value['viewport'];
  const [x, y, width, height, vw, vh] = [
    rect['x'],
    rect['y'],
    rect['width'],
    rect['height'],
    view['width'],
    view['height'],
  ].map(countOf);
  if (page === null || selector === null || selector === '' || tag === null || body === null || html === null)
    return null;
  if (!/^[a-z][a-z0-9-]*$/.test(tag)) return null;
  if (x == null || y == null || width == null || height == null || vw == null || vh == null) return null;
  return {
    id,
    page,
    selector,
    tag,
    text: body,
    html,
    rect: { x, y, width, height },
    viewport: { width: vw, height: vh },
  };
}

/** The words of the block (from the copy catalog, in the person's language). */
export interface ReferencesBlockWords {
  /** The line above the references. */
  readonly intro: string;
  /** One reference's heading: its number, page and selector. */
  readonly heading: (n: number, page: string, selector: string) => string;
  /** Where the element sat: its tag (and text), its box, the view's size. */
  readonly element: (reference: PreviewReference, text: string) => string;
}

/**
 * The block a message carries for its references: what the agent reads to find the element in the project (the page,
 * a selector that matches it there, its text and HTML, where it sat in the view). Plain Markdown, so the person sees
 * exactly what was sent.
 */
export function referencesBlock(references: readonly PreviewReference[], words: ReferencesBlockWords): string {
  if (references.length === 0) return '';
  const fence = (html: string): string => {
    const longest = Math.max(2, ...Array.from(html.matchAll(/`+/g), (m) => m[0].length));
    const ticks = '`'.repeat(longest + 1);
    return [`${ticks}${FENCE_LANGUAGE}`, html, ticks].join('\n');
  };
  const parts = references.map((reference, index) =>
    [
      words.heading(index + 1, reference.page, reference.selector),
      words.element(reference, clip(reference.text, 160)),
      fence(reference.html),
    ].join('\n'),
  );
  return `\n\n---\n${words.intro}\n\n${parts.join('\n\n')}`;
}

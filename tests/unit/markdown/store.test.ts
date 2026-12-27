/** RenderStore / RenderCache semantics: per-key notification, identity, pinning, budget, deferral. */
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { RenderedBlock } from '../../../src/app/markdown/api.ts';
import { MarkdownRenderStore, type EntryMeta, type MessageSnapshot } from '../../../src/app/markdown/renderStore.ts';

const block = (ordinal: number): RenderedBlock => ({
  ordinal,
  element: createElement('p', null, String(ordinal)),
  stable: true,
  codeTexts: [],
});

const ready = (blocks: readonly RenderedBlock[]): MessageSnapshot => ({
  status: 'ready',
  blocks,
  plainText: '',
  streaming: false,
});

const meta = (cost: number, overrides: Partial<EntryMeta> = {}): EntryMeta => ({
  conversationId: 'c1',
  cost,
  streaming: false,
  ...overrides,
});

describe('MarkdownRenderStore', () => {
  it('notifies only the changed key, with immutable snapshots and increasing rev', () => {
    const store = new MarkdownRenderStore();
    const a = vi.fn();
    const b = vi.fn();
    store.subscribe('a', a);
    store.subscribe('b', b);
    const first = store.set('a', ready([block(0)]), meta(1));
    const second = store.set('a', ready([...first.blocks, block(1)]), meta(2));
    expect(a).toHaveBeenCalledTimes(2);
    expect(b).not.toHaveBeenCalled();
    expect(second).not.toBe(first);
    expect(second.rev).toBe(first.rev + 1);
    expect(second.blocks[0]).toBe(first.blocks[0]);
    expect(store.get('a')).toBe(second);
  });

  it('fires stream-publish listeners only for stream publishes, after the key listeners', () => {
    const store = new MarkdownRenderStore();
    const order: string[] = [];
    store.subscribe('s', () => order.push('row'));
    const unsubscribe = store.onStreamPublish((key) => order.push(`publish:${key}`));
    store.set('s', ready([]), meta(1));
    store.set('s', ready([]), meta(1, { streaming: true }), true);
    expect(order).toEqual(['row', 'row', 'publish:s']);
    unsubscribe();
    store.set('s', ready([]), meta(1), true);
    expect(order.at(-1)).toBe('row');
  });

  it('never evicts subscribed or streaming entries; released rows rejoin the cache as most recent', () => {
    const store = new MarkdownRenderStore({ maxCost: 10 });
    store.set('pinned', ready([block(0)]), meta(4, { conversationId: 'old' }));
    const unsubscribe = store.subscribe('pinned', () => undefined);
    store.set('live', ready([block(0)]), meta(50, { conversationId: 'old', streaming: true }));
    store.set('gone', ready([block(0)]), meta(4, { conversationId: 'old' }));
    // Two more conversations open and render: 'old' is neither open nor rendered last any more.
    store.set('x', ready([block(0)]), meta(4, { conversationId: 'x' }));
    store.subscribe('x', () => undefined);
    store.set('y', ready([block(0)]), meta(4, { conversationId: 'y' }));
    store.set('y2', ready([block(0)]), meta(4, { conversationId: 'y' }));
    // Evictable: gone (4, old), y + y2 (8, y — rendered last) = 12 > 10 → 'old' gives up what it can.
    expect(store.get('gone')).toBeUndefined();
    expect(store.get('pinned')).toBeDefined();
    expect(store.get('live')).toBeDefined();
    expect(store.cachedCost).toBe(8);
    // Released: back in the cache (as its conversation's most recent entry), and counted.
    unsubscribe();
    expect(store.get('pinned')).toBeDefined();
    expect(store.cachedCost).toBe(12);
  });

  it('keeps every loaded message of the open conversation, whatever the budget, through a full traversal', () => {
    // A 1,000-row thread at 10 nodes a row against a 2,000-node budget, read bottom → top → bottom the way a
    // virtualized timeline mounts and unmounts its rows (a window of 20): nothing is ever evicted.
    const store = new MarkdownRenderStore({ maxCost: 2_000 });
    const rows = Array.from({ length: 1_000 }, (_, index) => `m${String(index)}`);
    for (const key of rows) store.set(key, ready([block(0)]), meta(10, { conversationId: 'huge' }));
    const mounted = new Map<string, () => void>();
    const show = (from: number): void => {
      const window = new Set(rows.slice(Math.max(0, from), from + 20));
      for (const key of window)
        if (!mounted.has(key))
          mounted.set(
            key,
            store.subscribe(key, () => undefined),
          );
      for (const [key, unsubscribe] of [...mounted]) {
        if (window.has(key)) continue;
        unsubscribe();
        mounted.delete(key);
      }
    };
    for (let from = 980; from >= 0; from -= 7) show(from);
    for (let from = 0; from <= 980; from += 7) show(from);
    expect(store.openConversation).toBe('huge');
    for (const key of rows) expect(store.get(key), key).toBeDefined();
    expect(store.size).toBe(1_000);
  });

  it('evicts other conversations first, the one viewed longest ago first; the open one never', () => {
    const store = new MarkdownRenderStore({ maxCost: 30 });
    const view = (key: string): void => {
      store.subscribe(key, () => undefined)();
    };
    for (const id of ['a', 'b', 'c']) {
      for (let index = 0; index < 2; index++) {
        store.set(`${id}${String(index)}`, ready([block(0)]), meta(5, { conversationId: id }));
      }
    }
    // Viewed in the order b, a, c: c is open, b was viewed longest ago.
    view('b0');
    view('a0');
    view('c0');
    expect(store.openConversation).toBe('c');
    // 30 nodes cached; 10 more (in the open conversation) push it to 40: b goes first, all of it.
    store.set('c2', ready([block(0)]), meta(5, { conversationId: 'c' }));
    store.set('c3', ready([block(0)]), meta(5, { conversationId: 'c' }));
    expect(['b0', 'b1'].map((key) => store.get(key))).toEqual([undefined, undefined]);
    expect(['a0', 'a1', 'c0', 'c1', 'c2', 'c3'].every((key) => store.get(key) !== undefined)).toBe(true);
    // The open conversation alone over budget: everything else goes, it keeps all of its rows.
    for (let index = 4; index < 10; index++) {
      store.set(`c${String(index)}`, ready([block(0)]), meta(5, { conversationId: 'c' }));
    }
    expect(store.get('a0')).toBeUndefined();
    expect(store.get('a1')).toBeUndefined();
    expect(store.size).toBe(10);
    expect(store.cachedCost).toBe(50);
  });

  it('makes the previously open conversation evictable once another one opens (its LRU rows first)', () => {
    const store = new MarkdownRenderStore({ maxCost: 20 });
    for (let index = 0; index < 4; index++) {
      store.set(`a${String(index)}`, ready([block(0)]), meta(5, { conversationId: 'a' }));
    }
    store.subscribe('a3', () => undefined)();
    store.get('a0');
    // b's history is parsed before its first row mounts: a is still open, b rendered last — both stay.
    store.set('b0', ready([block(0)]), meta(5, { conversationId: 'b' }));
    store.set('b1', ready([block(0)]), meta(5, { conversationId: 'b' }));
    expect(store.size).toBe(6);
    // b opens (b0 mounts, pinned): a is evictable now, its least recently used row (a1) goes.
    store.subscribe('b0', () => undefined);
    expect(store.openConversation).toBe('b');
    expect(store.get('a1')).toBeUndefined();
    expect(['a0', 'a2', 'a3', 'b0', 'b1'].every((key) => store.get(key) !== undefined)).toBe(true);
  });

  it('keeps a render larger than the whole budget when it is stored', () => {
    const store = new MarkdownRenderStore({ maxCost: 10 });
    store.set('big', ready([block(0)]), meta(50, { conversationId: 'other' }));
    expect(store.get('big')).toBeDefined();
    // ...and lets it go first under the next pressure (it is not the open conversation's).
    store.set('next', ready([block(0)]), meta(4, { conversationId: 'other2' }));
    expect(store.get('big')).toBeUndefined();
    expect(store.get('next')).toBeDefined();
  });

  it('moves an entry to its new conversation on retag', () => {
    const store = new MarkdownRenderStore({ maxCost: 10 });
    store.set('s', ready([block(0)]), meta(6, { conversationId: '' }));
    store.retag('s', 'c9');
    expect(store.evictConversation('')).toEqual([]);
    expect(store.evictConversation('c9')).toEqual(['s']);
    expect(store.cachedCost).toBe(0);
  });

  it('defers an upgrade of a visible plain fallback until the row unmounts', () => {
    const store = new MarkdownRenderStore();
    store.set('k', { status: 'plain', blocks: [], plainText: 'text', streaming: false }, meta(1, { deferred: true }));
    const listener = vi.fn();
    const unsubscribe = store.subscribe('k', listener);
    store.upgrade('k', ready([block(0)]), meta(2));
    expect(store.get('k')?.status).toBe('plain');
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
    expect(store.get('k')?.status).toBe('ready');
  });

  it('upgrades at once when nobody shows the entry', () => {
    const store = new MarkdownRenderStore();
    store.set('k', { status: 'plain', blocks: [], plainText: 'text', streaming: false }, meta(1, { deferred: true }));
    store.upgrade('k', ready([block(0)]), meta(2));
    expect(store.get('k')?.status).toBe('ready');
  });

  it('evicts a conversation but keeps its live streams', () => {
    const store = new MarkdownRenderStore();
    store.set('a', ready([]), meta(1));
    store.set('b', ready([]), meta(1, { conversationId: 'c2' }));
    store.set('s', ready([]), meta(1, { streaming: true }));
    expect(store.evictConversation('c1')).toEqual(['a']);
    expect(store.get('a')).toBeUndefined();
    expect(store.get('b')).toBeDefined();
    expect(store.get('s')).toBeDefined();
  });
});

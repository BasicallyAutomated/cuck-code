/**
 * The timeline's RenderGate (src/features/chat/timeline/render-gate.ts): a streaming row holds its render while the
 * user scrolls up, a row that finishes during the hold keeps it until the hold ends, and the hold ends only in a
 * frame with no scroll activity of its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RenderedMessage, RenderStore, RowKey } from '../../../../src/app/markdown/index.ts';
import { ACTIVITY_HOLD_MS, RenderGate } from '../../../../src/features/chat/timeline/render-gate.ts';

const KEY: RowKey = 'reply';

function message(rev: number, streaming: boolean): RenderedMessage {
  return { key: KEY, status: 'ready', rev, blocks: [], plainText: `rev ${String(rev)}`, streaming };
}

function storeOf(current: { value: RenderedMessage | undefined }): RenderStore {
  return {
    get: () => current.value,
    subscribe: () => () => undefined,
    onStreamPublish: () => () => undefined,
  };
}

describe('RenderGate', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds a streaming row while held, and shows the live render once released', () => {
    const live = { value: message(1, true) as RenderedMessage | undefined };
    const store = storeOf(live);
    const gate = new RenderGate();
    expect(gate.read(store, KEY)?.rev).toBe(1);
    gate.activity();
    live.value = message(2, true);
    expect(gate.read(store, KEY)?.rev).toBe(1);
    gate.release();
    expect(gate.read(store, KEY)?.rev).toBe(2);
  });

  it('keeps the render of a row that finished during the hold until the hold ends', () => {
    const live = { value: message(1, true) as RenderedMessage | undefined };
    const store = storeOf(live);
    const gate = new RenderGate();
    gate.read(store, KEY);
    gate.activity();
    live.value = message(2, true);
    const held = gate.read(store, KEY);
    live.value = message(3, false);
    expect(gate.read(store, KEY)).toBe(held);
    const notified = vi.fn();
    gate.subscribe(notified);
    gate.release();
    expect(notified).toHaveBeenCalledOnce();
    expect(gate.read(store, KEY)?.rev).toBe(3);
  });

  it('never holds a row that had finished before the hold', () => {
    const live = { value: message(1, false) as RenderedMessage | undefined };
    const store = storeOf(live);
    const gate = new RenderGate();
    gate.activity();
    expect(gate.read(store, KEY)?.rev).toBe(1);
    live.value = message(2, false);
    expect(gate.read(store, KEY)?.rev).toBe(2);
  });

  it('ends the hold in the first frame after the delay with no scroll activity of its own', () => {
    const gate = new RenderGate();
    gate.activity();
    vi.advanceTimersByTime(ACTIVITY_HOLD_MS);
    expect(gate.held).toBe(true);
    // A slow frame: its scroll events (activity) come before its animation callbacks.
    gate.activity();
    vi.advanceTimersToNextFrame();
    expect(gate.held).toBe(true);
    vi.advanceTimersByTime(ACTIVITY_HOLD_MS);
    vi.advanceTimersToNextFrame();
    expect(gate.held).toBe(false);
  });
});

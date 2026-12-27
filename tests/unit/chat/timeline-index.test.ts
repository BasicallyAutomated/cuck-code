/** TimelineIndex: membership is owned here, and only membership changes replace `ids`. */
import { describe, expect, it, vi } from 'vitest';
import type { Message } from '../../../src/api/contract/index.ts';
import { TimelineIndex, renderKeyOf } from '../../../src/features/chat/state/timeline-index.ts';
import { generateThread } from '../../../src/mocks/chat.mock.ts';
import { must } from './harness.tsx';

const thread = generateThread(1, 300, 'c1');
const slice = (from: number, to: number): Message[] => thread.slice(from, to);

describe('TimelineIndex', () => {
  it('prepends older pages in order and counts the rows added in front', () => {
    const index = new TimelineIndex('c1');
    index.prepend(slice(200, 300));
    expect(index.ids).toEqual(slice(200, 300).map(renderKeyOf));
    expect(index.membership.prepended).toBe(100);
    const added = index.prepend(slice(100, 200));
    expect(added).toBe(100);
    expect(index.ids).toEqual(slice(100, 300).map(renderKeyOf));
    expect(index.membership.prepended).toBe(200);
    expect(index.membership.messageCount).toBe(300);
  });

  it('skips messages it already has (by id or client id) and only updates their data', () => {
    const index = new TimelineIndex('c1');
    index.prepend(slice(250, 300));
    const before = index.ids;
    const changed = { ...thread[260], content: 'edited' } as Message;
    expect(index.prepend([changed])).toBe(0);
    expect(index.ids).toBe(before);
    expect(index.get(renderKeyOf(changed))?.message.content).toBe('edited');
  });

  it('keeps ids Object.is-stable when a message completes, and notifies only that row', () => {
    const index = new TimelineIndex('c1');
    index.prepend(slice(0, 10));
    const optimistic: Message = {
      id: 'tmp',
      clientMessageId: 'tmp',
      conversationId: 'c1',
      role: 'assistant',
      content: '',
      status: 'streaming',
      position: 11,
      createdAt: '2026-10-01T00:00:00.000Z',
    };
    index.append(optimistic);
    const ids = index.ids;
    const membership = vi.fn();
    const row = vi.fn();
    const other = vi.fn();
    index.subscribe(membership);
    index.subscribeRow('tmp', row);
    index.subscribeRow(renderKeyOf(must(thread[0])), other);

    // Server echo (new id, same client id), then completion: data changes only.
    expect(index.update({ ...optimistic, id: 'srv-1' })).toBe(true);
    expect(index.update({ ...optimistic, id: 'srv-1', status: 'complete', content: 'done' })).toBe(true);
    expect(index.ids).toBe(ids);
    expect(membership).not.toHaveBeenCalled();
    expect(row).toHaveBeenCalledTimes(2);
    expect(other).not.toHaveBeenCalled();
    // The slot is found by its server id too.
    expect(index.slotOf('srv-1')).toBe('tmp');
    expect(index.get('tmp')?.renderKey).toBe('tmp');
  });

  it('regenerate moves the replacement into the replaced slot (same key, new render key)', () => {
    const index = new TimelineIndex('c1');
    index.prepend(slice(0, 4));
    const replaced = must(thread[3]);
    const slot = renderKeyOf(replaced);
    const ids = index.ids;
    const replacement: Message = {
      ...replaced,
      id: 'srv-new',
      clientMessageId: 'cli-new',
      replacesMessageId: replaced.id,
    };
    expect(index.update(replacement, slot)).toBe(true);
    expect(index.ids).toBe(ids);
    expect(index.get(slot)?.renderKey).toBe('cli-new');
    expect(index.slotOf('cli-new')).toBe(slot);
  });

  it('appends optimistic rows and removes a placeholder that never existed', () => {
    const index = new TimelineIndex('c1');
    index.prepend(slice(0, 2));
    const user: Message = {
      id: 'u',
      clientMessageId: 'u',
      conversationId: 'c1',
      role: 'user',
      content: 'hi',
      status: 'complete',
      position: 3,
      createdAt: '2026-10-01T00:00:00.000Z',
    };
    expect(index.append(user)).toBe('u');
    expect(index.append({ ...user, id: 'a', clientMessageId: 'a', role: 'assistant', position: 4 })).toBe('a');
    expect(index.membership.messageCount).toBe(4);
    index.remove('a');
    expect(index.ids.at(-1)).toBe('u');
    expect(index.membership.messageCount).toBe(3);
    expect(index.lastPosition).toBe(3);
  });

  it('remembers when appended rows arrived (they may glide in); history rows have no arrival', () => {
    const index = new TimelineIndex('c1');
    index.prepend(slice(10, 20));
    const user: Message = {
      id: 'u',
      clientMessageId: 'u',
      conversationId: 'c1',
      role: 'user',
      content: 'hi',
      status: 'complete',
      position: 21,
      createdAt: '2026-10-01T00:00:00.000Z',
    };
    const before = performance.now();
    index.append(user);
    const arrived = index.arrivedAt('u');
    expect(arrived).toBeGreaterThanOrEqual(before);
    expect(arrived).toBeLessThanOrEqual(performance.now());
    // The server echo of the same message is the same arrival, not a new one.
    index.append({ ...user, id: 'srv-u' });
    expect(index.arrivedAt('u')).toBe(arrived);
    // Rows from history, before or after the append: none.
    index.prepend(slice(0, 10));
    for (const message of slice(0, 20)) expect(index.arrivedAt(renderKeyOf(message))).toBeUndefined();
    // A removed slot forgets its arrival.
    index.remove('u');
    expect(index.arrivedAt('u')).toBeUndefined();
  });

  it('keeps unsent rows (a refused send) out of the set: no position counted, set size unchanged', () => {
    const index = new TimelineIndex('c1');
    index.prepend(slice(0, 4));
    const failed = (id: string, position: number, role: Message['role']): Message => ({
      id,
      clientMessageId: id,
      conversationId: 'c1',
      role,
      content: role === 'user' ? 'hello' : '',
      status: role === 'user' ? 'complete' : 'error',
      position,
      createdAt: '2026-10-01T00:00:00.000Z',
    });
    index.append(failed('u1', 5, 'user'));
    index.append(failed('a1', 6, 'assistant'));
    expect(index.membership.messageCount).toBe(6);
    const membership = vi.fn();
    const row = vi.fn();
    const other = vi.fn();
    index.subscribe(membership);
    index.subscribeRow('u1', row);
    index.subscribeRow(renderKeyOf(must(thread[0])), other);

    index.setUnsent(['u1', 'a1'], true);
    expect(index.get('u1')?.unsent).toBe(true);
    expect(index.lastPosition).toBe(4);
    expect(index.membership.messageCount).toBe(4);
    expect(row).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    expect(membership).toHaveBeenCalledTimes(1);
    // The next send takes the positions the server assigns, without colliding with the unsent pair's count.
    index.append(failed('u2', index.lastPosition + 1, 'user'));
    expect(index.membership.messageCount).toBe(5);

    // Unknown keys are remembered: rows inserted later start out unsent.
    index.setUnsent(['late'], true);
    index.append(failed('late', 9, 'assistant'));
    expect(index.get('late')?.unsent).toBe(true);
    expect(index.membership.messageCount).toBe(5);

    // Counted again (re-sent), then removed: nothing is left behind.
    index.setUnsent(['u1'], false);
    expect(index.membership.messageCount).toBe(5);
    index.remove('late');
    index.remove('a1');
    expect(index.get('a1')).toBeUndefined();
  });

  it('recounts the set size when a server echo lowers an optimistic position', () => {
    const index = new TimelineIndex('c1');
    index.prepend(slice(0, 4));
    const optimistic: Message = {
      id: 'u',
      clientMessageId: 'u',
      conversationId: 'c1',
      role: 'user',
      content: 'hi',
      status: 'complete',
      position: 7,
      createdAt: '2026-10-01T00:00:00.000Z',
    };
    index.append(optimistic);
    expect(index.membership.messageCount).toBe(7);
    index.update({ ...optimistic, id: 'srv-u', position: 5 });
    expect(index.membership.messageCount).toBe(5);
    expect(index.lastPosition).toBe(5);
  });

  it('takes the larger of the server count and the highest local position as the set size', () => {
    const index = new TimelineIndex('c1');
    index.prepend(slice(290, 300));
    expect(index.membership.messageCount).toBe(300);
    index.setServerCount(10_000);
    expect(index.membership.messageCount).toBe(10_000);
  });

  it('prepends a page onto 10,000 loaded rows well within a frame', () => {
    const big = generateThread(1, 10_100, 'big');
    const page = big.slice(0, 100);
    // Best of three fresh indexes: one preemption or GC pause on a busy machine is not the code being slow, while a
    // prepend that copies the loaded rows is slow every time.
    const times = [0, 1, 2].map(() => {
      const index = new TimelineIndex('big');
      index.prepend(big.slice(100));
      const start = performance.now();
      index.prepend(page);
      const spent = performance.now() - start;
      expect(index.size).toBe(10_100);
      return spent;
    });
    expect(Math.min(...times)).toBeLessThan(4);
  });
});

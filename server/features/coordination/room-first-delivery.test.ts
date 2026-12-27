/**
 * A session's first room delivery is the room's recent life, not its history (2026-11-26: a local test session
 * opened on "expired claims from another agent about an unrelated deployment"). A claim that has expired and a post
 * older than a day are left out of the FIRST delivery; a current post arrives, and later deliveries carry new posts
 * whatever they are.
 */
import { describe, expect, it } from 'vitest';
import { RoomService, RoomState } from './room.ts';
import { MemoryRoomStore } from './room-store.ts';
import type { NewPost, RoomRef } from './room-types.ts';

const HOUR = 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const room: RoomRef = { key: 'org:o1', scope: 'org', orgId: 'o1', projectId: null };

const post = (over: Partial<NewPost> & Pick<NewPost, 'id' | 'text' | 'at'>): NewPost => ({
  roomKey: room.key,
  scope: 'org',
  orgId: 'o1',
  projectId: null,
  kind: 'text',
  authorKind: 'agent',
  authorName: 'another agent',
  authorPersonId: 'p2',
  authorSessionId: 's-other',
  resource: null,
  expiresAt: null,
  forAgent: null,
  holderSessionId: null,
  holderPersonId: null,
  releases: null,
  releasedAt: null,
  ...over,
});

describe('a session’s first room delivery', () => {
  it('leaves out expired claims and posts older than a day; keeps what is current', async () => {
    const store = new MemoryRoomStore();
    await store.insert(post({ id: 'old', text: 'two days ago', at: NOW - 48 * HOUR }));
    await store.insert(
      post({
        id: 'expired',
        text: 'claim on buildhost',
        at: NOW - 3 * HOUR,
        kind: 'claim',
        resource: { kind: 'machine', name: 'buildhost' },
        expiresAt: NOW - HOUR,
        holderSessionId: 's-other',
      }),
    );
    await store.insert(post({ id: 'current', text: 'an hour ago', at: NOW - HOUR }));
    const service = new RoomService(store, new RoomState({ now: () => NOW }));
    const first = await service.deliver({ sessionId: 's1', personId: 'p1' }, [room]);
    expect(first.posts.map((one) => one.id)).toEqual(['current']);
    // Later deliveries are the new posts as they come.
    await store.insert(post({ id: 'next', text: 'just now', at: NOW }));
    const later = await service.deliver({ sessionId: 's1', personId: 'p1' }, [room]);
    expect(later.posts.map((one) => one.id)).toEqual(['next']);
  });
});

/**
 * api.worker's delta relay: deltas go to the current port; a new port (markdown.worker respawned) gets
 * every active stream re-opened in full, ended streams are forgotten, and the old port is closed.
 */
import { describe, expect, it } from 'vitest';
import { createDeltaRelay, type DeltaPortLike } from '../../../src/api/worker/delta-relay.ts';
import type { DeltaPortMessage } from '../../../src/workers/markdown/protocol.ts';

function recordingPort(): DeltaPortLike & { readonly posted: DeltaPortMessage[]; closed: boolean } {
  const posted: DeltaPortMessage[] = [];
  const port = {
    posted,
    closed: false,
    postMessage(message: DeltaPortMessage) {
      posted.push(message);
    },
    close() {
      port.closed = true;
    },
  };
  return port;
}

describe('createDeltaRelay', () => {
  it('forwards every delta to the current port', () => {
    const relay = createDeltaRelay();
    const port = recordingPort();
    relay.attach(port);
    const messages: DeltaPortMessage[] = [
      { type: 'stream.open', docId: 'a', initialText: '' },
      { type: 'stream.append', docId: 'a', seq: 1, delta: 'Hi' },
      { type: 'stream.end', docId: 'a', status: 'complete', content: 'Hi' },
    ];
    for (const message of messages) relay.sink(message);
    expect(port.posted).toEqual(messages);
    expect(relay.openDocs()).toEqual([]);
  });

  it('re-opens every active stream in full on a new port, closes the old one, then continues there', () => {
    const relay = createDeltaRelay();
    const first = recordingPort();
    relay.attach(first);
    relay.sink({ type: 'stream.open', docId: 'a', initialText: 'Start ' });
    relay.sink({ type: 'stream.append', docId: 'a', seq: 1, delta: 'one ' });
    relay.sink({ type: 'stream.append', docId: 'a', seq: 2, delta: 'two' });
    relay.sink({ type: 'stream.open', docId: 'b', initialText: '' });
    relay.sink({ type: 'stream.open', docId: 'done', initialText: '' });
    relay.sink({ type: 'stream.end', docId: 'done', status: 'complete', content: 'x' });
    expect(relay.openDocs()).toEqual(['a', 'b']);

    const second = recordingPort();
    relay.attach(second);
    expect(first.closed).toBe(true);
    // Ended streams are not re-opened (their end went to the old port; the completed message ends them).
    expect(second.posted).toEqual([
      { type: 'stream.open', docId: 'a', initialText: 'Start one two' },
      { type: 'stream.open', docId: 'b', initialText: '' },
    ]);
    relay.sink({ type: 'stream.append', docId: 'a', seq: 3, delta: '!' });
    expect(second.posted.at(-1)).toEqual({ type: 'stream.append', docId: 'a', seq: 3, delta: '!' });
    expect(first.posted).toHaveLength(6);
  });

  it('tracks streams without a port, so a later port catches up; re-attaching the same port is a no-op', () => {
    const relay = createDeltaRelay();
    relay.sink({ type: 'stream.open', docId: 'a', initialText: '' });
    relay.sink({ type: 'stream.append', docId: 'a', seq: 1, delta: 'so far' });
    const port = recordingPort();
    relay.attach(port);
    relay.attach(port);
    expect(port.closed).toBe(false);
    expect(port.posted).toEqual([{ type: 'stream.open', docId: 'a', initialText: 'so far' }]);
  });
});

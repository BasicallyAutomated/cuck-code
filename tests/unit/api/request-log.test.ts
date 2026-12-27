import { describe, expect, it } from 'vitest';
import { RequestLog } from '../../../src/api/worker/backend.ts';

describe('the request log', () => {
  it('keeps every page of a walk through the 10,000-message thread, though each page is followed by its replies’ call reads', () => {
    const log = new RequestLog(() => 0);
    for (let page = 0; page < 100; page++) {
      log.record('listMessages', { conversationId: 'conv-huge', query: { limit: 100 } }, 'ok');
      for (let reply = 0; reply < 50; reply++)
        log.record('getMessageCalls', { messageId: `m${String(page)}-${String(reply)}` }, 'ok');
    }
    expect(log.entries().filter((entry) => entry.endpoint === 'listMessages')).toHaveLength(100);
  });
});

/**
 * An exported HTML file's stylesheet (src/app/export/stylesheet.ts: tokens only, their values from the live
 * document) and the conversation loader (src/app/export/load.ts: every page of the history, oldest first).
 */
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../src/api/client.ts';
import type { Conversation, CursorPage, Message } from '../../../src/api/contract/index.ts';
import { loadConversationExport } from '../../../src/app/export/load.ts';
import { exportStylesheet, stylesheetTokens } from '../../../src/app/export/stylesheet.ts';

describe('exportStylesheet', () => {
  it('copies every token it uses into :root and names nothing else', () => {
    const tokens = stylesheetTokens();
    expect(tokens).toContain('--color-fg');
    expect(tokens).toContain('--color-syntax-keyword');
    const css = exportStylesheet((token) => (token === '--color-fg' ? 'light-dark(#111, #eee)' : 'X'));
    expect(css).toContain('--color-fg: light-dark(#111, #eee);');
    expect(css).toContain('.syn-keyword {\n  color: var(--color-syntax-keyword);\n}');
    expect(css).toContain('@media print {');
    // Raw colours only arrive through the token values: the rules themselves name tokens.
    const rules = css.slice(css.indexOf('}\n') + 2);
    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('leaves out a token the document does not define', () => {
    expect(exportStylesheet(() => '')).not.toContain('--color-fg:');
  });
});

function message(position: number): Message {
  return {
    id: `m-${String(position)}`,
    conversationId: 'c-1',
    role: position % 2 === 0 ? 'assistant' : 'user',
    content: String(position),
    status: 'complete',
    position,
    createdAt: '2026-10-17T12:00:00.000Z',
  };
}

describe('loadConversationExport', () => {
  it('follows prevCursor to the oldest page and orders the messages', async () => {
    const pages: Record<string, CursorPage<Message>> = {
      newest: { data: [message(5), message(6)], prevCursor: 'p2', nextCursor: null },
      p2: { data: [message(3), message(4)], prevCursor: 'p1', nextCursor: 'x' },
      p1: { data: [message(1), message(2)], prevCursor: null, nextCursor: 'x' },
    };
    const listMessages = vi.fn((_id: string, query: { readonly before?: string }) =>
      Promise.resolve(pages[query.before ?? 'newest'] as CursorPage<Message>),
    );
    const api = {
      getConversation: () => Promise.resolve({ id: 'c-1' } as Conversation),
      listMessages,
    } as unknown as Pick<ApiClient, 'getConversation' | 'listMessages'>;
    const result = await loadConversationExport(api, 'c-1');
    expect(result.messages.map((m) => m.position)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(listMessages).toHaveBeenCalledTimes(3);
  });
});

/** The chat canvas's pure state: the URL parameter, versions, the document in context, file names, the saved width. */
import { describe, expect, it } from 'vitest';
import { STORAGE_KEYS } from '../../../../config/storage-keys.ts';
import type { Message, MessagePart } from '../../../../src/api/contract/index.ts';
import type { FeatureRoute } from '../../../../src/app/features/manifest.ts';
import { ROUTE_SEGMENTS } from '../../../../src/app/route-paths.ts';
import {
  collectSteps,
  mergeSteps,
  DEFAULT_CONVERSATION_SIZE,
  documentInContext,
  markdownFileName,
  readCanvasParam,
  readConversationSize,
  withCanvasParam,
  writeConversationSize,
} from '../../../../src/features/chat/canvas/canvas-state.ts';
import { documentsPathIn } from '../../../../src/features/chat/canvas/context.ts';
import { createSafeStorage, type StorageBackend } from '../../../../src/lib/storage.ts';

const part = (documentId: string, version: number, action: 'created' | 'edited' = 'edited'): MessagePart => ({
  type: 'document',
  documentId,
  action,
  title: 'Plan',
  version,
  summary: `v${String(version)}`,
});

const message = (role: Message['role'], parts?: MessagePart[]): Message => ({
  id: `m-${String(Math.random())}`,
  conversationId: 'c',
  role,
  content: '',
  status: 'complete',
  position: 1,
  createdAt: '2026-10-14T00:00:00.000Z',
  ...(parts === undefined ? {} : { parts }),
});

function memoryBackend(): StorageBackend & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

describe('the ?canvas= parameter', () => {
  it('reads the open document, treating an empty value as none', () => {
    expect(readCanvasParam('?canvas=doc-1&x=2')).toBe('doc-1');
    expect(readCanvasParam('?canvas=')).toBeNull();
    expect(readCanvasParam('?x=2')).toBeNull();
    expect(readCanvasParam('')).toBeNull();
  });

  it('sets and removes it, keeping the other parameters', () => {
    expect(withCanvasParam('?x=2', 'doc 7')).toBe('?x=2&canvas=doc+7');
    expect(readCanvasParam(withCanvasParam('?x=2', 'doc 7'))).toBe('doc 7');
    expect(withCanvasParam('?canvas=doc-1&x=2', null)).toBe('?x=2');
    expect(withCanvasParam('?canvas=doc-1', null)).toBe('');
    expect(withCanvasParam('?canvas=doc-1', 'doc-2')).toBe('?canvas=doc-2');
  });
});

describe('versions and context', () => {
  const thread = [
    message('user'),
    message('assistant', [{ type: 'text', text: 'Here' }, part('doc-1', 1, 'created')]),
    message('assistant', [part('doc-2', 1, 'created')]),
    message('assistant', [part('doc-1', 3)]),
    // A user message never carries the assistant's versions; a repeated version adds nothing.
    message('user', [part('doc-1', 9)]),
    message('assistant', [part('doc-1', 3)]),
  ];

  it('collects one step per version of a document, oldest first', () => {
    expect(collectSteps(thread, 'doc-1')).toEqual([
      { version: 1, action: 'created', summary: 'v1' },
      { version: 3, action: 'edited', summary: 'v3' },
    ]);
    expect(collectSteps(thread, 'nope')).toEqual([]);
  });

  it("merges the server's assistant versions with the loaded replies' (the person's saves are not steps)", () => {
    const listed = [
      { version: 1, createdAt: '2026-10-01T00:00:00.000Z', author: 'assistant', action: 'created', summary: 'old' },
      { version: 2, createdAt: '2026-10-01T00:01:00.000Z', author: 'user' },
      { version: 3, createdAt: '2026-10-01T00:02:00.000Z', author: 'assistant', action: 'edited', summary: 'v3' },
    ] as const;
    // A reply beyond the loaded pages (v1) is a step; a reply just written (v4) is one before the list has it.
    expect(
      mergeSteps(listed, [
        { version: 3, action: 'edited', summary: 'v3' },
        { version: 4, action: 'edited', summary: 'v4' },
      ]),
    ).toEqual([
      { version: 1, action: 'created', summary: 'old' },
      { version: 3, action: 'edited', summary: 'v3' },
      { version: 4, action: 'edited', summary: 'v4' },
    ]);
    // No list (loading or failed): the replies' steps alone.
    expect(mergeSteps(undefined, collectSteps(thread, 'doc-1'))).toEqual(collectSteps(thread, 'doc-1'));
  });

  it('puts the open document in context, else the newest one a reply wrote', () => {
    expect(documentInContext('doc-9', thread)).toBe('doc-9');
    expect(documentInContext(null, thread)).toBe('doc-1');
    expect(documentInContext(null, thread.slice(0, 3))).toBe('doc-2');
    expect(documentInContext(null, [message('user'), message('assistant')])).toBeNull();
  });
});

describe('download names', () => {
  it('turns the title into a lowercase hyphenated .md name', () => {
    expect(markdownFileName('Launch plan')).toBe('launch-plan.md');
    expect(markdownFileName('  Café — Q3 notes! ')).toBe('cafe-q3-notes.md');
    expect(markdownFileName('')).toBe('document.md');
    expect(markdownFileName('***')).toBe('document.md');
    expect(markdownFileName('a'.repeat(100))).toBe(`${'a'.repeat(60)}.md`);
  });
});

describe('the saved width', () => {
  it('round-trips a valid size and refuses nonsense', () => {
    const backend = memoryBackend();
    const storage = createSafeStorage(() => backend);
    expect(readConversationSize(storage)).toBe(DEFAULT_CONVERSATION_SIZE);
    writeConversationSize(62.5, storage);
    expect(readConversationSize(storage)).toBe(62.5);
    writeConversationSize(400, storage);
    expect(readConversationSize(storage)).toBe(62.5);
    backend.data.set(STORAGE_KEYS.chatCanvas, '{"v":1,"data":"wide"}');
    expect(readConversationSize(storage)).toBe(DEFAULT_CONVERSATION_SIZE);
  });

  it('never throws when storage does', () => {
    const storage = createSafeStorage(() => {
      throw new Error('SecurityError');
    });
    expect(readConversationSize(storage)).toBe(DEFAULT_CONVERSATION_SIZE);
    expect(() => {
      writeConversationSize(40, storage);
    }).not.toThrow();
  });
});

describe('Open in Documents', () => {
  const route = (id: string, optionalParam?: string): FeatureRoute =>
    ({
      id,
      titleKey: 'shell.routes.chat',
      load: () => Promise.resolve({}),
      ...(optionalParam ? { optionalParam } : {}),
    }) as unknown as FeatureRoute;

  it('has no link when the Documents tab does not ship', () => {
    expect(documentsPathIn([route('chat', 'conversationId')], 'doc-1')).toBeNull();
  });

  // Only while the tab exists in this tree (`pnpm feature:remove documents` removes its route segment).
  it.skipIf(!('documents' in ROUTE_SEGMENTS))('links to the document in the Documents tab when it ships', () => {
    expect(documentsPathIn([route('chat', 'conversationId'), route('documents', 'documentId')], 'doc 1')).toBe(
      `/${(ROUTE_SEGMENTS as Readonly<Record<string, string>>)['documents'] ?? ''}/doc%201`,
    );
  });
});

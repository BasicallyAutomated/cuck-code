/**
 * The canvas on a chat on sessions, beyond opening (one chat, lane 17c coverage audit; the old assistant view's
 * canvas.test.tsx cases that lived only there): typing in the canvas autosaves through the documents API; the
 * document's versions step back and forth (an earlier one read-only, "latest" returns); `?canvas=` opens a document
 * on an open chat; a card's Open focuses the title and Close returns focus to the card; a compact
 * layout opens it in a Sheet; a messenger conversation never has one. Over the in-process mock backend and the real
 * surface (SessionThread).
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import type { Message } from '../../../../src/api/contract/index.ts';
import { CANVAS_REPLY } from '../../../../src/mocks/chat.mock.ts';
import { seedDocuments } from '../../../../src/mocks/documents.mock.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { createFakeLayoutController, TestProviders } from '../../shell/harness.tsx';
import { requested } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    chat: { canvas: true, richCanvas: false },
  }),
);

stubJsdomScrollerHeight();
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
  vi.restoreAllMocks();
});

type Env = ReturnType<typeof createChatTestEnv>;

function open(env: Env, chatId: string, search = '', layout?: ReturnType<typeof createFakeLayoutController>) {
  return render(
    <TestProviders services={env.services} {...(layout === undefined ? {} : { layout })}>
      <MemoryRouter initialEntries={[`/chat/${chatId}${search}`]}>
        <Routes>
          <Route
            path="/chat/:id"
            element={<SessionThread id={chatId} compact={false} fallback={() => <p>chat store view</p>} />}
          />
        </Routes>
      </MemoryRouter>
    </TestProviders>,
  );
}

const composer = () =>
  waitFor(
    () => {
      const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: t('code.chats.composerLabel') });
      expect(box).toBeEnabled();
      return box;
    },
    { timeout: 8000 },
  );
const titleField = () => screen.findByRole('textbox', { name: t('chat.canvas.titleLabel') }, { timeout: 8000 });
const bodyField = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: t('chat.canvas.bodyLabel') });

/** A new chat whose first reply is the draft: the canvas is open on it. */
async function draftOpen(env: Env): Promise<string> {
  const chat = await env.services.api.startProjectlessChat({});
  open(env, chat.id);
  const field = await composer();
  fireEvent.change(field, { target: { value: 'Please draft a launch plan' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(async () => {
    expect(await titleField()).toHaveValue(CANVAS_REPLY.title);
  });
  return chat.id;
}

describe('the canvas on a chat on sessions: editing, versions, focus', () => {
  it('typing in the canvas autosaves through the documents API', async () => {
    const env = createChatTestEnv();
    await draftOpen(env);
    fireEvent.change(await bodyField(), { target: { value: `${CANVAS_REPLY.body} A` } });
    await waitFor(
      () => {
        expect(screen.getByText(t('ui.documentEditor.save.saved'))).toBeVisible();
      },
      { timeout: 6000 },
    );
    expect(await requested(env)).toContain('updateDocument');
  });

  it('steps through the document’s versions the replies wrote, an earlier one read-only, and back to the latest', async () => {
    const [seeded] = seedDocuments();
    if (seeded === undefined) throw new Error('a seeded document expected');
    const env = createChatTestEnv();
    const chat = await env.services.api.startProjectlessChat({});
    const at = '2026-12-09T08:00:00.000Z';
    const reply = (n: number, action: 'created' | 'edited'): Message => ({
      id: `t${String(n)}`,
      conversationId: chat.id,
      role: 'assistant',
      content: 'Done.',
      status: 'complete',
      position: n * 2,
      createdAt: at,
      parts: [
        { type: 'text', text: 'Done.' },
        { type: 'document', documentId: seeded.id, action, title: seeded.title, version: n, summary: 'A note' },
      ],
    });
    const user = (n: number): Message => ({
      id: `t${String(n)}:in`,
      conversationId: chat.id,
      role: 'user',
      content: 'Write it up',
      status: 'complete',
      position: n * 2 - 1,
      createdAt: at,
    });
    vi.spyOn(env.services.api, 'listCodeSessionMessages').mockResolvedValue({
      data: [user(1), reply(1, 'created'), user(2), reply(2, 'edited')],
      prevCursor: null,
      nextCursor: null,
    });
    open(env, chat.id, `?canvas=${seeded.id}`);
    const canvas = await screen.findByRole(
      'region',
      { name: t('chat.canvas.region', { title: seeded.title }) },
      { timeout: 8000 },
    );
    expect(await within(canvas).findByText(t('ui.branchNavigator.counter', { index: '2', count: '2' }))).toBeVisible();
    fireEvent.click(within(canvas).getByRole('button', { name: t('ui.branchNavigator.previous') }));
    expect(await within(canvas).findByText(t('chat.canvas.version.title', { index: '1', count: '2' }))).toBeVisible();
    await waitFor(async () => {
      expect(await requested(env)).toContain('getDocumentVersion');
    });
    fireEvent.click(within(canvas).getByRole('button', { name: t('chat.canvas.version.latest') }));
    expect(await within(canvas).findByText(t('ui.branchNavigator.counter', { index: '2', count: '2' }))).toBeVisible();
    expect(await requested(env)).toContain('listDocumentVersions');
  });

  it('?canvas= opens the document on an open chat', async () => {
    const env = createChatTestEnv();
    const chat = await env.services.api.startProjectlessChat({});
    open(env, chat.id, '?canvas=doc-weekly-sync');
    await waitFor(async () => {
      expect(await titleField()).toHaveValue('Weekly sync — 29 September');
    });
  });

  it('a card’s Open focuses the title; Close returns focus to the card', async () => {
    const env = createChatTestEnv();
    await draftOpen(env);
    const name = t('chat.canvas.region', { title: CANVAS_REPLY.title });
    const region = await screen.findByRole('region', { name });
    fireEvent.click(within(region).getByRole('button', { name: t('chat.canvas.close') }));
    await waitFor(() => {
      expect(screen.queryByRole('region', { name })).toBeNull();
    });
    const card = await screen.findByRole('button', { name: t('ui.documentCard.open') });
    card.focus();
    fireEvent.click(card);
    await waitFor(async () => {
      expect(await titleField()).toHaveFocus();
    });
    fireEvent.click(
      within(await screen.findByRole('region', { name })).getByRole('button', { name: t('chat.canvas.close') }),
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: t('ui.documentCard.open') })).toHaveFocus();
    });
  });

  it('a compact layout opens it in a Sheet', async () => {
    const env = createChatTestEnv();
    const chat = await env.services.api.startProjectlessChat({});
    open(env, chat.id, '', createFakeLayoutController('compact'));
    const field = await composer();
    fireEvent.change(field, { target: { value: 'Please draft a launch plan' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    const sheet = await screen.findByRole('dialog', { name: t('chat.canvas.label') }, { timeout: 8000 });
    await waitFor(() => {
      expect(within(sheet).getByRole('textbox', { name: t('chat.canvas.titleLabel') })).toHaveValue(CANVAS_REPLY.title);
    });
    expect(screen.queryByRole('region', { name: t('chat.canvas.region', { title: CANVAS_REPLY.title }) })).toBeNull();
  });
});

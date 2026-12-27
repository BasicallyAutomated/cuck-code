/**
 * Export end to end in-process (capability `export` on): the dialogs load the content from the mock backend, build
 * the file and hand it to the platform (Download where it saves files, Copy where it does not); PDF opens the
 * print view, whose Save as PDF calls `Platform.print`; a document's HTML comes from the markdown engine.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Platform, SaveFileRequest } from '../../../src/platform/types.ts';
import { useConversationExport, useDocumentExport } from '../../../src/app/export/use-export.tsx';
import { PrintView } from '../../../src/app/export/PrintView.tsx';
import { PRINT_ROUTE_ID, PRINT_ROUTE_PATH } from '../../../src/app/export/routes.ts';
import { buildRoutes, ROOT_ROUTE_ID } from '../../../src/app/router.tsx';
import { paths } from '../../../src/app/route-paths.ts';
import { t } from '../../../src/copy/index.ts';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { MESSENGER_IDS } from '../../../src/mocks/messaging.mock.ts';
import { Button } from '@cuckcode/ui';
import {
  createChatTestEnv,
  disposeChatTestEnvs,
  renderWithChat,
  stubJsdomScrollerHeight,
  type ChatTestEnv,
} from '../chat/harness.tsx';
import { openConversation, waitForMessages } from '../features/chat/conversation.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    messaging: { enabled: true },
    export: { conversations: true, documents: true, pdf: true },
    chat: { thinking: true, toolCalls: true, citations: true, attachments: true },
  }),
);

stubJsdomScrollerHeight();

afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
});

const RESEARCH = MOCK_CONVERSATION_IDS.research;

/** A saved file's text (the writers hand over strings). */
const textOf = (file: SaveFileRequest | undefined): string => (typeof file?.data === 'string' ? file.data : '');

function Where() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}

function ConversationHarness() {
  const exporter = useConversationExport();
  if (exporter === null) return null;
  const item = exporter.itemFor(RESEARCH);
  return (
    <>
      <Button onClick={'onSelect' in item ? item.onSelect : () => undefined}>{t('exporting.action')}</Button>
      {exporter.dialog}
      <Where />
    </>
  );
}

function DocumentHarness() {
  const exporter = useDocumentExport();
  if (exporter === null) return null;
  return (
    <>
      <Button
        onClick={() => {
          exporter.open('doc-planning-notes');
        }}
      >
        {t('exporting.action')}
      </Button>
      {exporter.dialog}
      <Where />
    </>
  );
}

function open(env: ChatTestEnv, ui: React.ReactNode, at = '/chat') {
  const router = createMemoryRouter(
    [
      { path: '/*', element: ui },
      { path: PRINT_ROUTE_PATH, element: <PrintView /> },
    ],
    { initialEntries: [at] },
  );
  renderWithChat(env, <RouterProvider router={router} />);
  return router;
}

function withPlatform(platform: Partial<Platform>) {
  return createChatTestEnv({ platform });
}

/** Opens the dialog (unless it is open), picks the format and runs its action once the content has loaded. */
async function exportAs(formatLabel: string, actionLabel: string, opened = false): Promise<void> {
  if (!opened) fireEvent.click(screen.getByRole('button', { name: t('exporting.action') }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('radio', { name: formatLabel }));
  const action = within(dialog).getByRole('button', { name: actionLabel });
  await waitFor(() => {
    expect(within(dialog).queryByRole('status')).toBeNull();
  });
  fireEvent.click(action);
}

describe('conversation export', () => {
  it('is Export… in the conversation header’s More menu', async () => {
    const env = createChatTestEnv();
    // A messenger conversation: the chat store's view draws those only since one chat step 17 (owner-approved test
    // update; an assistant chat is the one chat's surface).
    openConversation(env, MESSENGER_IDS.alex);
    await waitForMessages(8);
    fireEvent.click(screen.getByRole('button', { name: t('chat.thread.actions') }));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('exporting.action') }));
    expect(await screen.findByRole('dialog', { name: t('exporting.dialog.conversationTitle') })).toBeInTheDocument();
  });

  it('downloads Markdown with the chosen parts', async () => {
    const saveFile = vi.fn((_file: SaveFileRequest) => Promise.resolve(true));
    const env = withPlatform({ saveFile, print: vi.fn() });
    open(env, <ConversationHarness />);
    fireEvent.click(screen.getByRole('button', { name: t('exporting.action') }));
    fireEvent.click(await screen.findByRole('checkbox', { name: t('exporting.options.thinking.label') }));
    await exportAs(t('exporting.formats.markdown.label'), t('exporting.actions.download'), true);
    await waitFor(() => {
      expect(saveFile).toHaveBeenCalledTimes(1);
    });
    const file = saveFile.mock.calls[0]?.[0];
    expect(file?.name).toBe('how-far-do-swallows-migrate.md');
    expect(file?.type).toContain('text/markdown');
    expect(textOf(file)).toMatch(/^# How far do swallows migrate\?/);
    expect(textOf(file)).toContain(`**${t('exporting.file.thinking')}**`);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('downloads JSON in the contract shapes', async () => {
    const saveFile = vi.fn((_file: SaveFileRequest) => Promise.resolve(true));
    const env = withPlatform({ saveFile });
    open(env, <ConversationHarness />);
    await exportAs(t('exporting.formats.json.label'), t('exporting.actions.download'));
    await waitFor(() => {
      expect(saveFile).toHaveBeenCalledTimes(1);
    });
    const parsed = JSON.parse(textOf(saveFile.mock.calls[0]?.[0])) as {
      kind: string;
      conversation: { id: string };
      messages: { position: number }[];
    };
    expect(parsed.kind).toBe('conversation');
    expect(parsed.conversation.id).toBe(RESEARCH);
    expect(parsed.messages.map((m) => m.position)).toEqual(
      [...parsed.messages.map((m) => m.position)].sort((a, b) => a - b),
    );
  });

  it('copies where the platform cannot save files', async () => {
    const copyText = vi.fn((_text: string) => Promise.resolve(true));
    const env = withPlatform({ copyText });
    open(env, <ConversationHarness />);
    await exportAs(t('exporting.formats.markdown.label'), t('exporting.actions.copy'));
    await waitFor(() => {
      expect(copyText).toHaveBeenCalledTimes(1);
    });
    expect(copyText.mock.calls[0]?.[0]).toMatch(/^# How far do swallows migrate\?/);
  });

  it('opens the print view for PDF with the chosen options, where Save as PDF prints', async () => {
    const print = vi.fn();
    const env = withPlatform({ print });
    const router = open(env, <ConversationHarness />);
    await exportAs(t('exporting.formats.pdf.label'), t('exporting.actions.print'));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(paths.print('conversation', RESEARCH));
    });
    expect(router.state.location.search).toContain('include=');
    expect(await screen.findByRole('heading', { level: 1, name: 'How far do swallows migrate?' })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByRole('article').length).toBeGreaterThan(1);
    });
    fireEvent.click(screen.getByRole('button', { name: t('exporting.print.save') }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('offers no PDF where the platform cannot print', async () => {
    const env = createChatTestEnv();
    open(env, <ConversationHarness />);
    fireEvent.click(screen.getByRole('button', { name: t('exporting.action') }));
    await screen.findByRole('radio', { name: t('exporting.formats.json.label') });
    expect(screen.queryByRole('radio', { name: t('exporting.formats.pdf.label') })).toBeNull();
  });
});

describe('the print route', () => {
  it('routes beside the shell when export.pdf is on', () => {
    // Other switches add their own routes beside root (privacy's layout): the print route is one of them.
    const ids = buildRoutes(false).map((route) => route.id);
    expect(ids[0]).toBe(ROOT_ROUTE_ID);
    expect(ids.filter((id) => id === PRINT_ROUTE_ID)).toHaveLength(1);
  });
});

describe('document export', () => {
  it('downloads the Markdown as stored', async () => {
    const saveFile = vi.fn((_file: SaveFileRequest) => Promise.resolve(true));
    const env = withPlatform({ saveFile });
    open(env, <DocumentHarness />);
    await exportAs(t('exporting.formats.markdown.label'), t('exporting.actions.download'));
    await waitFor(() => {
      expect(saveFile).toHaveBeenCalledTimes(1);
    });
    const stored = await env.services.api.getDocument('doc-planning-notes');
    expect(saveFile.mock.calls[0]?.[0]).toMatchObject({ name: 'q4-planning-notes.md', data: stored.body });
  });

  it('downloads a standalone web page rendered by the markdown pipeline', async () => {
    const saveFile = vi.fn((_file: SaveFileRequest) => Promise.resolve(true));
    const env = withPlatform({ saveFile });
    open(env, <DocumentHarness />);
    await exportAs(t('exporting.formats.html.label'), t('exporting.actions.download'));
    await waitFor(() => {
      expect(saveFile).toHaveBeenCalledTimes(1);
    });
    const file = saveFile.mock.calls[0]?.[0];
    expect(file?.name).toBe('q4-planning-notes.html');
    const html = textOf(file);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<title>Q4 planning notes</title>');
    expect(html).toContain('<h1>Q4 planning notes</h1>');
    expect(html).not.toContain('<script');
  });

  it('prints a document', async () => {
    const env = withPlatform({ print: vi.fn() });
    open(env, <DocumentHarness />, paths.print('document', 'doc-planning-notes'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Q4 planning notes' })).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: t('exporting.print.region', { title: 'Q4 planning notes' }) }),
    ).toBeTruthy();
  });
});

/**
 * The import dialog's flow (capability `agents.import`): no file → a field error; a file the worker cannot read →
 * its reason; a good file → the preview with everything chosen; Import sends batches of IMPORT_BATCH_SIZE in order
 * with only the chosen conversations; a failed batch stops with a danger callout and "Import the rest" resumes
 * there; the summary links to the chat. The worker read is a test double here (it has its own tests).
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ImportConversationsRequest,
  ImportConversationsResult,
  ImportedConversation,
} from '../../../../src/api/contract/index.ts';
import { ApiRequestError } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import type { ImportReadResult } from '../../../../src/features/agents/import/client.ts';
import { feature } from '../../../../src/features/agents/feature.ts';
import { ImportDialog } from '../../../../src/features/agents/import/ImportDialog.tsx';
import { IMPORT_BATCH_SIZE } from '../../../../src/features/agents/import/use-import.ts';
import { createFakeApi, createTestServices, TestProviders } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { agents: { import: true } }),
);

afterEach(cleanup);

const conversation = (index: number): ImportedConversation => ({
  sourceId: `src-${String(index)}`,
  title: `Conversation ${String(index)}`,
  createdAt: '2026-01-02T10:00:00.000Z',
  messages: [{ role: 'user', content: 'Hi', createdAt: null }],
});

const parsed = (count: number): ImportReadResult => ({
  ok: true,
  source: 'chatgpt',
  conversations: Array.from({ length: count }, (_, index) => conversation(index + 1)),
  skippedCount: 0,
});

type Importer = (body: ImportConversationsRequest) => Promise<ImportConversationsResult>;

function renderDialog(read: ImportReadResult, importer: Importer) {
  const importConversations = vi.fn(importer);
  const api = createFakeApi({ importConversations, subscribe: () => () => undefined });
  const services = createTestServices({ api });
  const readFile = vi.fn(() => Promise.resolve(read));
  const router = createMemoryRouter(
    [{ path: '*', element: <ImportDialog open onOpenChange={() => undefined} flow={{ readFile }} /> }],
    { initialEntries: ['/chat?settings'] },
  );
  render(
    <TestProviders services={services}>
      <RouterProvider router={router} />
    </TestProviders>,
  );
  return { importConversations, readFile };
}

const accepted: Importer = (body) =>
  Promise.resolve({
    importedCount: body.conversations.length,
    skippedCount: 0,
    conversationIds: body.conversations.map((item) => `conv-${item.sourceId}`),
  });

async function pickFile(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error('file input missing');
  await user.upload(input, new File(['[]'], 'conversations.json', { type: 'application/json' }));
}

const readButton = () => screen.getByRole('button', { name: t('agents.import.dialog.read') });

describe('the import dialog', () => {
  it('is reached from a settings section of the Agents tab while its switch is on', () => {
    expect(feature.settingsSections?.map((section) => section.id)).toContain('agents-import');
  });

  it('asks for a file first, then shows why a file could not be read', async () => {
    const user = userEvent.setup();
    renderDialog({ ok: false, reason: 'unknown_format' }, accepted);
    await user.click(readButton());
    expect((await screen.findAllByText(t('agents.import.errors.noFile'))).length).toBeGreaterThan(0);
    await pickFile(user);
    expect(screen.getByText(t('agents.import.file.chosen', { name: 'conversations.json' }))).toBeInTheDocument();
    await user.click(readButton());
    expect((await screen.findAllByText(t('agents.import.errors.unknownFormat'))).length).toBeGreaterThan(0);
  });

  it('previews every conversation chosen, imports only the chosen ones in batches, and sums up', async () => {
    const user = userEvent.setup();
    const { importConversations } = renderDialog(parsed(60), accepted);
    await pickFile(user);
    await user.click(readButton());
    const table = await screen.findByRole('table', { name: t('agents.import.preview.label') });
    // Leave one out.
    await user.click(
      within(table).getByRole('checkbox', { name: t('agents.import.preview.select', { title: 'Conversation 1' }) }),
    );
    await user.click(screen.getByRole('button', { name: t('agents.import.dialog.importOther', { count: '59' }) }));
    await waitFor(() => {
      expect(screen.getByText(t('agents.import.result.imported.other', { count: '59' }))).toBeInTheDocument();
    });
    const sizes = importConversations.mock.calls.map(([body]) => body.conversations.length);
    expect(sizes).toEqual([IMPORT_BATCH_SIZE, IMPORT_BATCH_SIZE, 59 - 2 * IMPORT_BATCH_SIZE]);
    const sent = importConversations.mock.calls.flatMap(([body]) => body.conversations.map((item) => item.sourceId));
    expect(sent).not.toContain('src-1');
    expect(importConversations.mock.calls[0]?.[0].source).toBe('chatgpt');
    expect(screen.getByRole('link', { name: t('agents.import.result.openChat') })).toHaveAttribute(
      'href',
      '/chat/conv-src-2',
    );
  });

  it('refuses to import nothing', async () => {
    const user = userEvent.setup();
    const { importConversations } = renderDialog(parsed(2), accepted);
    await pickFile(user);
    await user.click(readButton());
    const table = await screen.findByRole('table', { name: t('agents.import.preview.label') });
    for (const title of ['Conversation 1', 'Conversation 2']) {
      await user.click(within(table).getByRole('checkbox', { name: t('agents.import.preview.select', { title }) }));
    }
    await user.click(screen.getByRole('button', { name: t('agents.import.dialog.importOther', { count: '0' }) }));
    expect(screen.getByText(t('agents.import.errors.noneSelected'))).toBeInTheDocument();
    expect(importConversations).not.toHaveBeenCalled();
  });

  it('stops at a failed batch and resumes from it with "Import the rest"', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const flaky: Importer = (body) => {
      calls += 1;
      if (calls === 2) {
        return Promise.reject(
          new ApiRequestError({ code: 'unavailable', message: 'down', retryable: true, requestId: 'r-1' }),
        );
      }
      return accepted(body);
    };
    const { importConversations } = renderDialog(parsed(60), flaky);
    await pickFile(user);
    await user.click(readButton());
    await screen.findByRole('table', { name: t('agents.import.preview.label') });
    await user.click(screen.getByRole('button', { name: t('agents.import.dialog.importOther', { count: '60' }) }));
    expect(await screen.findByText(t('agents.import.failed.title'))).toBeInTheDocument();
    expect(screen.getByText(t('errors.code.unavailable'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('agents.import.dialog.importRest') }));
    await waitFor(() => {
      expect(screen.getByText(t('agents.import.result.imported.other', { count: '60' }))).toBeInTheDocument();
    });
    const firsts = importConversations.mock.calls.map(([body]) => body.conversations[0]?.sourceId);
    // The second batch is sent again, then the third.
    expect(firsts).toEqual(['src-1', 'src-26', 'src-26', 'src-51']);
  });
});

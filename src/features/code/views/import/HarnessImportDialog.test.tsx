/**
 * Picking single chats in Import › Import from other harness, against the in-process mock backend: a project's chats
 * are listed ticked, unticking three of five makes the import name just the other two, and leaving them all ticked
 * names none (the whole project, as before).
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CreateCodeImportRequest,
  HarnessImportSourceList,
  ImportHarnessChatsRequest,
} from '../../../../api/contract/index.ts';
import { createInProcessApiClient } from '../../../../api/index.ts';
import { t } from '../../../../copy/index.ts';
import { createTestServices, TestProviders } from '../../../../../tests/unit/shell/harness.tsx';
import { HarnessImportDialog } from './HarnessImportDialog.tsx';

afterEach(() => {
  cleanup();
});

const TITLES = ['Add subtraction', 'Set up the repo', 'Fix the build', 'Write the docs', 'Rename things'];

const SOURCES: HarnessImportSourceList = {
  sources: [
    {
      id: 'opencode',
      name: 'OpenCode',
      storage: '~/.local/share/opencode',
      availability: { state: 'available' },
      projects: [
        {
          key: 'prj_tiny',
          name: 'tiny-math',
          path: '/home/me/tiny-math',
          chats: 5,
          chatList: TITLES.map((title, n) => ({
            id: `ses_${String(n)}`,
            title,
            updatedAt: '2026-12-01T10:00:00.000Z',
          })),
          instructionFiles: [],
          configFiles: [],
          updatedAt: '2026-12-01T10:00:00.000Z',
          importable: true,
          reason: null,
        },
      ],
    },
  ],
};

function renderDialog() {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const sent: CreateCodeImportRequest[] = [];
  const api = {
    ...handle.client,
    listHarnessImportSources: () => Promise.resolve(SOURCES),
    createCodeImport: (...args: Parameters<typeof handle.client.createCodeImport>) => {
      sent.push(args[0]);
      return handle.client.createCodeImport(...args);
    },
  };
  render(
    <TestProviders services={createTestServices({ api, apiHandle: handle })}>
      <HarnessImportDialog open onOpenChange={() => undefined} onClaude={() => undefined} onStarted={() => undefined} />
    </TestProviders>,
  );
  return { sent };
}

async function openOpenCode() {
  const user = userEvent.setup();
  const dialog = await screen.findByRole('dialog');
  await user.click(await within(dialog).findByRole('radio', { name: /OpenCode/ }));
  await within(dialog).findByRole('checkbox', { name: TITLES[0] ?? '' });
  return { user, dialog };
}

describe('picking single chats to import', () => {
  it('lists the five chats ticked and imports only the two left ticked', async () => {
    const { sent } = renderDialog();
    const { user, dialog } = await openOpenCode();
    for (const title of TITLES) expect(within(dialog).getByRole('checkbox', { name: title })).toBeChecked();
    for (const title of TITLES.slice(2)) await user.click(within(dialog).getByRole('checkbox', { name: title }));
    await user.click(
      within(dialog).getByRole('button', { name: t('code.imports.harnessImport.submit', { name: 'OpenCode' }) }),
    );
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.projects[0]?.source).toEqual({
      kind: 'harness',
      harness: 'opencode',
      project: 'prj_tiny',
      chats: ['ses_0', 'ses_1'],
    });
  });

  it('negative control: leaving every chat ticked names none, so the whole project comes', async () => {
    const { sent } = renderDialog();
    const { user, dialog } = await openOpenCode();
    await user.click(
      within(dialog).getByRole('button', { name: t('code.imports.harnessImport.submit', { name: 'OpenCode' }) }),
    );
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.projects[0]?.source).toEqual({ kind: 'harness', harness: 'opencode', project: 'prj_tiny' });
  });

  it('cannot import with no chat ticked', async () => {
    renderDialog();
    const { user, dialog } = await openOpenCode();
    for (const title of TITLES) await user.click(within(dialog).getByRole('checkbox', { name: title }));
    expect(
      within(dialog).getByRole('button', { name: t('code.imports.harnessImport.submit', { name: 'OpenCode' }) }),
    ).toBeDisabled();
  });
});

describe('OpenCode’s folderless chats', () => {
  const LOOSE: HarnessImportSourceList = {
    sources: [
      {
        ...(SOURCES.sources[0] as HarnessImportSourceList['sources'][number]),
        projects: [
          {
            key: 'global',
            name: 'global',
            path: '',
            chats: 2,
            folderless: true,
            chatList: [
              { id: 'ses_a', title: 'How do I untar?', updatedAt: '2026-12-01T10:00:00.000Z' },
              { id: 'ses_b', title: 'A regex question', updatedAt: '2026-12-01T09:00:00.000Z' },
            ],
            instructionFiles: [],
            configFiles: [],
            updatedAt: '2026-12-01T10:00:00.000Z',
            importable: true,
            reason: null,
          },
        ],
      },
    ],
  };

  it('imports the picked one as a projectless chat, and Open goes to it (no project is made)', async () => {
    const handle = createInProcessApiClient({
      scenario: { global: 'populated', endpoints: {} },
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const sent: ImportHarnessChatsRequest[] = [];
    const projects: CreateCodeImportRequest[] = [];
    const opened: string[] = [];
    const api = {
      ...handle.client,
      listHarnessImportSources: () => Promise.resolve(LOOSE),
      createCodeImport: (...args: Parameters<typeof handle.client.createCodeImport>) => {
        projects.push(args[0]);
        return handle.client.createCodeImport(...args);
      },
      importHarnessChats: (body: ImportHarnessChatsRequest) => {
        sent.push(body);
        return Promise.resolve({
          chats: [
            {
              chatId: 'ses_a',
              sessionId: '00000000-0000-4000-8000-0000000000a1',
              title: 'How do I untar?',
              messages: 2,
              reason: null,
            },
          ],
        });
      },
    };
    render(
      <TestProviders services={createTestServices({ api, apiHandle: handle })}>
        <HarnessImportDialog
          open
          onOpenChange={() => undefined}
          onClaude={() => undefined}
          onStarted={() => undefined}
          onOpenChat={(sessionId) => opened.push(sessionId)}
        />
      </TestProviders>,
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('radio', { name: /OpenCode/ }));
    await user.click(await within(dialog).findByRole('checkbox', { name: 'A regex question' }));
    await user.click(
      within(dialog).getByRole('button', {
        name: t('code.imports.harnessImport.folderless.submit.one', { count: '1' }),
      }),
    );
    await user.click(
      await within(dialog).findByRole('button', { name: t('code.imports.harnessImport.folderless.open') }),
    );
    expect(sent).toEqual([{ harness: 'opencode', project: 'global', chats: ['ses_a'] }]);
    expect(projects).toEqual([]);
    expect(opened).toEqual(['00000000-0000-4000-8000-0000000000a1']);
  });
});

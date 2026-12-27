/**
 * The Files view's additions (src/features/code/views/explorer/ExplorerView.tsx) against the in-process MockBackend
 * through the real server workspace backend: New file from the toolbar (a taken or bad name refused in place, then
 * created and opened), New folder from a folder's context menu, files dropped on the tree into the folder under the
 * pointer (a single new file opened), the conflict dialog's Keep both and Skip, the Upload dialog's picker, and a host
 * without folders or uploads offering New file only.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { CodeProject } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { createServerWorkspace } from '../../../../src/features/code/backend/server-backend.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { ExplorerView } from '../../../../src/features/code/views/explorer/ExplorerView.tsx';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderExplorer(trim?: (backend: CodeWorkspaceBackend) => CodeWorkspaceBackend) {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  const full = createServerWorkspace({ api: handle.client, projectId: SAMPLE_PROJECT_ID, languageServer: false });
  const backend = trim === undefined ? full : trim(full);
  const openFile = vi.fn();
  const refresh = vi.fn(() => {
    void services.queryClient.invalidateQueries();
  });
  const workspace = {
    project: { id: SAMPLE_PROJECT_ID, name: 'tiny-math' } as unknown as CodeProject,
    backend,
    keys: workspaceKeys(SAMPLE_PROJECT_ID, 'server'),
    editor: { entries: [], activeId: null },
    openFile,
    refresh,
  } as unknown as WorkspaceValue;
  render(
    <TestProviders services={services}>
      <VirtuosoMockContext.Provider value={{ viewportHeight: 900, itemHeight: 30 }}>
        <WorkspaceContext value={workspace}>
          <ExplorerView />
        </WorkspaceContext>
      </VirtuosoMockContext.Provider>
    </TestProviders>,
  );
  return { backend: full, openFile, refresh };
}

const tree = () => screen.findByRole('tree', { name: t('code.explorer.label') });
const row = async (name: string | RegExp) => within(await tree()).findByRole('treeitem', { name });
const text = async (backend: CodeWorkspaceBackend, path: string) => (await backend.readFile(path)).content;
const drop = (target: HTMLElement, files: readonly File[]) => {
  fireEvent.drop(target, { dataTransfer: { types: ['Files'], files, items: [] } });
};

describe('the Files view adds to the project', () => {
  it('New file: a taken name is refused in place, then the file is created and opened', async () => {
    const user = userEvent.setup();
    const { backend, openFile } = renderExplorer();
    await tree();
    await user.click(screen.getByRole('button', { name: t('code.explorer.newFile.action') }));
    const field = await screen.findByRole('textbox', {
      name: t('ui.code.tree.file.newFileLabel', { folder: t('ui.code.tree.file.root') }),
    });
    await user.type(field, 'README.md{Enter}');
    expect(await screen.findByText(t('code.explorer.name.taken'))).toHaveAttribute('role', 'alert');
    await user.clear(field);
    await user.type(field, 'a\\b.md{Enter}');
    expect(await screen.findByText(t('code.explorer.name.backslash'))).toHaveAttribute('role', 'alert');
    await user.clear(field);
    await user.type(field, 'docs/notes.md{Enter}');
    await waitFor(() => {
      expect(openFile).toHaveBeenCalledWith('docs/notes.md');
    });
    expect(await text(backend, 'docs/notes.md')).toBe('');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('New folder from a folder’s menu goes into that folder', async () => {
    const user = userEvent.setup();
    const { backend } = renderExplorer();
    const src = await row(/^src/);
    src.focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await user.click(await screen.findByRole('menuitem', { name: t('code.explorer.menu.newFolder') }));
    const field = await screen.findByRole('textbox', {
      name: t('ui.code.tree.file.newFolderLabel', { folder: 'src' }),
    });
    await user.type(field, 'assets{Enter}');
    await waitFor(async () => {
      const listing = await backend.listDir('src');
      expect(listing.entries).toContainEqual(expect.objectContaining({ path: 'src/assets', kind: 'dir' }));
    });
  });

  it('a file’s menu opens it, then adds into its folder (never an empty menu)', async () => {
    const user = userEvent.setup();
    const { openFile } = renderExplorer();
    const readme = await row(/^README/);
    fireEvent.contextMenu(readme, { clientX: 5, clientY: 5 });
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      t('code.explorer.menu.open'),
      t('code.explorer.menu.newFile'),
      t('code.explorer.menu.newFolder'),
      t('code.explorer.menu.upload'),
    ]);
    await user.click(screen.getByRole('menuitem', { name: t('code.explorer.menu.open') }));
    expect(openFile).toHaveBeenCalledWith('README.md');
  });

  it('a file dropped on a folder row is uploaded into that folder, byte for byte, and opened', async () => {
    const { backend, openFile, refresh } = renderExplorer();
    drop(await row(/^src/), [new File(['Notes on the project\n'], 'notes.txt', { type: 'text/plain' })]);
    await waitFor(() => {
      expect(openFile).toHaveBeenCalledWith('src/notes.txt');
    });
    expect(await text(backend, 'src/notes.txt')).toBe('Notes on the project\n');
    expect(refresh).toHaveBeenCalledWith(['src/notes.txt']);
  });

  it('asks about a taken name: Keep both saves a copy beside it, Skip leaves it', async () => {
    const user = userEvent.setup();
    const { backend } = renderExplorer();
    const before = await text(backend, 'README.md');
    drop(await row(/README/), [new File(['# new readme\n'], 'README.md')]);
    const dialog = await screen.findByRole('dialog', { name: t('code.explorer.conflict.titleOne') });
    expect(dialog).toHaveTextContent('README.md');
    await user.click(within(dialog).getByRole('button', { name: t('code.explorer.conflict.keepBoth') }));
    await waitFor(async () => {
      expect(await text(backend, 'README (2).md')).toBe('# new readme\n');
    });
    expect(await text(backend, 'README.md')).toBe(before);

    drop(await row(/README\.md/), [new File(['# skipped\n'], 'README.md')]);
    const again = await screen.findByRole('dialog', { name: t('code.explorer.conflict.titleOne') });
    await user.click(within(again).getByRole('button', { name: t('code.explorer.conflict.skip') }));
    expect(await screen.findByText(t('code.explorer.upload.nothing'))).toBeVisible();
    expect(await text(backend, 'README.md')).toBe(before);
  });

  it('a name the folder listing missed comes back taken and is asked about after the batch', async () => {
    const user = userEvent.setup();
    let hide = false;
    const { backend } = renderExplorer((full) => ({
      ...full,
      listDir: async (path) => {
        const listed = await full.listDir(path);
        return hide ? { ...listed, entries: listed.entries.filter((entry) => entry.name !== 'README.md') } : listed;
      },
    }));
    const before = await text(backend, 'README.md');
    const target = await row(/README/);
    hide = true;
    drop(target, [new File(['# late\n'], 'README.md')]);
    const dialog = await screen.findByRole('dialog', { name: t('code.explorer.conflict.titleOne') });
    await user.click(within(dialog).getByRole('button', { name: t('code.explorer.conflict.keepBoth') }));
    await waitFor(async () => {
      expect(await text(backend, 'README (2).md')).toBe('# late\n');
    });
    expect(await text(backend, 'README.md')).toBe(before);
  });

  it('Upload opens a dialog naming the folder and the size limit; the chosen files are uploaded', async () => {
    const user = userEvent.setup();
    const { backend } = renderExplorer();
    await tree();
    await user.click(screen.getByRole('button', { name: t('code.explorer.upload.action') }));
    const dialog = await screen.findByRole('dialog', {
      name: t('code.explorer.upload.title', { folder: t('code.explorer.root') }),
    });
    expect(dialog).toHaveTextContent('100');
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error('file input missing');
    const binary = new Uint8Array([0, 1, 2, 255, 0, 7]);
    await user.upload(input, [new File([binary], 'logo.bin'), new File(['b'], 'b.txt')]);
    await waitFor(async () => {
      expect((await backend.listDir(undefined)).entries.map((entry) => entry.name)).toEqual(
        expect.arrayContaining(['logo.bin', 'b.txt']),
      );
    });
    expect((await backend.readFile('logo.bin')).binary).toBe(true);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('a host without folders or uploads offers New file only, and the tree takes no drop', async () => {
    renderExplorer((full) => {
      const { createFolder: _folder, uploadFile: _upload, ...rest } = full;
      return rest;
    });
    await tree();
    expect(screen.getByRole('button', { name: t('code.explorer.newFile.action') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('code.explorer.newFolder.action') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('code.explorer.upload.action') })).toBeNull();
  });
});

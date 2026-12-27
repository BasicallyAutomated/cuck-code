import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { FileTreeEntry, FileTreeProps, MenuItemSpec } from '../../types.ts';
import { FileTree } from './FileTree.tsx';

afterEach(cleanup);

const label = t('gallery.codingFiles.fileTree.label');

const ENTRIES: readonly FileTreeEntry[] = [
  {
    name: 'src',
    path: 'src',
    kind: 'dir',
    children: [
      { name: 'lib', path: 'src/lib', kind: 'dir' },
      { name: 'math.ts', path: 'src/math.ts', kind: 'file', git: 'modified' },
    ],
  },
  { name: 'README.md', path: 'README.md', kind: 'file', git: 'added' },
  { name: 'home', path: 'home', kind: 'symlink', outsideRoot: true },
];

function Harness(props: Partial<FileTreeProps>) {
  return (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 30 }}>
      <FileTree label={label} entries={ENTRIES} {...props} />
    </VirtuosoMockContext.Provider>
  );
}

const row = (name: string | RegExp): HTMLElement => screen.getByRole('treeitem', { name });

describe('FileTree', () => {
  it('shows each entry with its git state and says a link leaves the project', () => {
    render(<Harness defaultExpandedPaths={['src']} />);
    expect(row(/math\.ts/)).toHaveTextContent(t('ui.code.tree.git.modified'));
    expect(row(/math\.ts/)).toHaveAttribute('aria-level', '2');
    expect(row(/README/)).toHaveTextContent(t('ui.code.tree.git.added'));
    expect(row(/home/)).toHaveTextContent(t('ui.code.tree.file.outsideRoot'));
    expect(row(/^src/)).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens files and toggles folders with Enter or a click', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<Harness onOpen={onOpen} />);
    await user.click(row(/README/));
    expect(onOpen).toHaveBeenCalledWith(ENTRIES[1]);
    act(() => {
      row(/^src/).focus();
    });
    await user.keyboard('{Enter}');
    expect(row(/^src/)).toHaveAttribute('aria-expanded', 'true');
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('asks for a folder’s entries on its first expand, with a loading row meanwhile', async () => {
    const user = userEvent.setup();
    const onLoadChildren = vi.fn();
    render(<Harness defaultExpandedPaths={['src']} onLoadChildren={onLoadChildren} />);
    act(() => {
      row(/^lib/).focus();
    });
    await user.keyboard('{ArrowRight}');
    expect(onLoadChildren).toHaveBeenCalledWith(expect.objectContaining({ path: 'src/lib' }));
    expect(row(/^lib/)).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('treeitem', { name: t('ui.code.tree.loading') })).toBeInTheDocument();
    // A folder already listed is not asked for again.
    await user.keyboard('{Home}{ArrowLeft}{ArrowRight}');
    expect(onLoadChildren).toHaveBeenCalledTimes(1);
  });

  it('renames in place with F2: Enter saves, an invalid name is refused, Escape cancels; focus returns to the row', async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    render(<Harness onRename={onRename} />);
    act(() => {
      row(/README/).focus();
    });
    await user.keyboard('{F2}');
    const field = screen.getByRole('textbox', { name: t('ui.code.tree.file.renameLabel', { name: 'README.md' }) });
    expect(field).toHaveFocus();
    // The base name is selected, not the extension.
    expect((field as HTMLInputElement).selectionEnd).toBe('README'.length);
    await user.clear(field);
    await user.keyboard('{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent(t('ui.code.tree.file.renameEmpty'));
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(onRename).not.toHaveBeenCalled();
    await user.type(field, 'GUIDE.md{Enter}');
    expect(onRename).toHaveBeenCalledWith(ENTRIES[1], 'GUIDE.md');
    await waitFor(() => {
      expect(row(/README/)).toHaveFocus();
    });
    await user.keyboard('{F2}a{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(onRename).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(row(/README/)).toHaveFocus();
    });
  });

  it('has no renaming without onRename', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    act(() => {
      row(/README/).focus();
    });
    await user.keyboard('{F2}');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('opens the entry’s menu from Shift+F10, and a menu item can start a rename', async () => {
    const user = userEvent.setup();
    const menuItems = vi.fn(
      (entry: FileTreeEntry, actions: { readonly startRename: () => void }): readonly MenuItemSpec[] => [
        { id: 'rename', label: t('gallery.codingFiles.fileTree.menuRename'), onSelect: actions.startRename },
        {
          id: 'delete',
          label: t('gallery.codingFiles.fileTree.menuDelete'),
          onSelect: vi.fn(),
          disabled: entry.kind === 'dir',
        },
      ],
    );
    function Renamable() {
      const [entries, setEntries] = useState(ENTRIES);
      return (
        <Harness
          entries={entries}
          menuItems={menuItems}
          onRename={(entry, name) => {
            setEntries(
              entries.map((candidate) => (candidate.path === entry.path ? { ...candidate, name } : candidate)),
            );
          }}
        />
      );
    }
    render(<Renamable />);
    act(() => {
      row(/README/).focus();
    });
    await user.keyboard('{Shift>}{F10}{/Shift}');
    const menu = await screen.findByRole('menu', { name: t('ui.code.tree.file.menu', { name: 'README.md' }) });
    expect(menu).toBeInTheDocument();
    expect(menuItems).toHaveBeenLastCalledWith(ENTRIES[1], expect.anything());
    await user.click(screen.getByRole('menuitem', { name: t('gallery.codingFiles.fileTree.menuRename') }));
    const field = await screen.findByRole('textbox');
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    await user.clear(field);
    await user.type(field, 'NOTES.md{Enter}');
    expect(await screen.findByRole('treeitem', { name: /NOTES\.md/ })).toBeInTheDocument();
  });

  it('a right-click off every row opens no menu, not the one of the row right-clicked before', async () => {
    const menuItems = (entry: FileTreeEntry): readonly MenuItemSpec[] => [
      { id: 'rename', label: t('gallery.codingFiles.fileTree.menuRename'), onSelect: () => entry },
    ];
    render(<Harness menuItems={menuItems} />);
    const name = t('ui.code.tree.file.menu', { name: 'README.md' });
    fireEvent.contextMenu(row(/README/), { clientX: 5, clientY: 5 });
    expect(await screen.findByRole('menu', { name })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('menu', { name }), { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
    // The tree itself, below its rows.
    fireEvent.contextMenu(screen.getByRole('tree', { name: label }), { clientX: 5, clientY: 500 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('draws icons from `iconFor` when given', () => {
    const iconFor = vi.fn(() => 'fileData' as const);
    render(<Harness iconFor={iconFor} />);
    expect(iconFor).toHaveBeenCalledWith(ENTRIES[1]);
  });

  it('names a new file in place at the top of its folder: Enter hands the name over, Escape cancels', async () => {
    const user = userEvent.setup();
    const onCreateCommit = vi.fn();
    const onCreateCancel = vi.fn();
    const { rerender } = render(
      <Harness
        defaultExpandedPaths={['src']}
        creating={{ parentPath: 'src', kind: 'file' }}
        onCreateCommit={onCreateCommit}
        onCreateCancel={onCreateCancel}
      />,
    );
    const field = await screen.findByRole('textbox', {
      name: t('ui.code.tree.file.newFileLabel', { folder: 'src' }),
    });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    // First in its folder, one level in.
    const rows = screen.getAllByRole('treeitem');
    expect(rows[1]).toContainElement(field);
    expect(rows[1]).toHaveAttribute('aria-level', '2');
    await user.type(field, '  notes.md {Enter}');
    expect(onCreateCommit).toHaveBeenCalledWith('notes.md');
    // A refused name: the caller's reason under the field, which stays.
    rerender(
      <Harness
        defaultExpandedPaths={['src']}
        creating={{ parentPath: 'src', kind: 'file', error: t('ui.code.tree.file.renameEmpty') }}
        onCreateCommit={onCreateCommit}
        onCreateCancel={onCreateCancel}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(t('ui.code.tree.file.renameEmpty'));
    await user.keyboard('{Escape}');
    expect(onCreateCancel).toHaveBeenCalledTimes(1);
  });

  it('names a new folder at the root, and its row opens nothing when clicked', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onCreateCancel = vi.fn();
    render(<Harness creating={{ parentPath: '.', kind: 'dir' }} onOpen={onOpen} onCreateCancel={onCreateCancel} />);
    const field = await screen.findByRole('textbox', {
      name: t('ui.code.tree.file.newFolderLabel', { folder: t('ui.code.tree.file.root') }),
    });
    expect(screen.getAllByRole('treeitem')[0]).toContainElement(field);
    await user.click(screen.getAllByRole('treeitem')[0] ?? field);
    expect(onOpen).not.toHaveBeenCalled();
    // Left empty: nothing to create.
    await user.click(row(/README/));
    expect(onCreateCancel).toHaveBeenCalled();
  });

  it('takes dropped files into the folder under the pointer, a file row giving them to its folder', () => {
    const onDropFiles = vi.fn();
    render(<Harness defaultExpandedPaths={['src']} onDropFiles={onDropFiles} />);
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    const data = { types: ['Files'], files: [file], items: [], dropEffect: 'none' };
    // Over a folder: outlined while the files are over it.
    fireEvent.dragOver(row(/^src/), { dataTransfer: data });
    expect(row(/^src/).querySelector('[data-drop-target]')).not.toBeNull();
    fireEvent.drop(row(/^src/), { dataTransfer: data });
    expect(onDropFiles).toHaveBeenLastCalledWith('src', expect.objectContaining({ files: [file] }));
    expect(row(/^src/).querySelector('[data-drop-target]')).toBeNull();
    fireEvent.drop(row(/math\.ts/), { dataTransfer: data });
    expect(onDropFiles).toHaveBeenLastCalledWith('src', expect.anything());
    fireEvent.drop(row(/README/), { dataTransfer: data });
    expect(onDropFiles).toHaveBeenLastCalledWith('.', expect.anything());
    // A drag of text (not files) is not a drop of files.
    fireEvent.drop(row(/^src/), { dataTransfer: { types: ['text/plain'], files: [], items: [] } });
    expect(onDropFiles).toHaveBeenCalledTimes(3);
  });

  it('is no drop target without `onDropFiles`', () => {
    render(<Harness />);
    const event = createEvent.dragOver(row(/^src/), { dataTransfer: { types: ['Files'], files: [], items: [] } });
    fireEvent(row(/^src/), event);
    expect(event.defaultPrevented).toBe(false);
  });
});

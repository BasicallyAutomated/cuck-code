/**
 * A drop's files (src/features/code/views/tree-adds/dropped.ts): a dropped folder brings its files at their paths,
 * and Git's own `.git` (a repository's folder, a submodule's file, Windows' `.git.` spelling) is skipped unread and
 * counted, since the project refuses every file in it.
 */
import { describe, expect, it } from 'vitest';
import { droppedFiles, isGitEntry, walk } from '../../../../src/features/code/views/tree-adds/dropped.ts';

type Fake = FileSystemFileEntry | FileSystemDirectoryEntry;

const file = (name: string): FileSystemFileEntry =>
  ({
    name,
    isFile: true,
    isDirectory: false,
    file: (resolve: (file: File) => void) => {
      resolve(new File([name], name));
    },
  }) as unknown as FileSystemFileEntry;

const folder = (name: string, children: readonly Fake[], read: string[]): FileSystemDirectoryEntry =>
  ({
    name,
    isFile: false,
    isDirectory: true,
    createReader: () => {
      read.push(name);
      let given = false;
      return {
        readEntries: (resolve: (batch: Fake[]) => void) => {
          resolve(given ? [] : [...children]);
          given = true;
        },
      };
    },
  }) as unknown as FileSystemDirectoryEntry;

describe('a dropped folder', () => {
  it('brings its files at their paths and skips .git unread', async () => {
    const read: string[] = [];
    const repo = folder(
      'repo',
      [
        file('README.md'),
        folder('.git', [file('config'), folder('hooks', [file('pre-commit')], read)], read),
        folder('vendor', [file('.git'), file('lib.js')], read),
        folder('.GIT.', [file('x')], read),
      ],
      read,
    );
    const dropped = await walk([repo]);
    expect(dropped.files.map((item) => item.path)).toEqual(['repo/README.md', 'repo/vendor/lib.js']);
    expect(dropped.gitSkipped).toBe(3);
    expect(read).toEqual(['repo', 'vendor']);
  });

  it('names Git’s own entries, also as Windows spells them', () => {
    expect(['.git', '.GIT', '.git.', '.git ', '.git..'].every(isGitEntry)).toBe(true);
    expect(['.gitignore', 'git', '.github', 'a.git'].some(isGitEntry)).toBe(false);
  });
});

describe('a drop whose entries cannot be read', () => {
  it('falls back to the drop’s own files (the Linux desktop app builds them itself)', async () => {
    const built = new File(['bytes'], 'notes.md');
    const unreadable = {
      name: 'notes.md',
      isFile: true,
      isDirectory: false,
      file: (_resolve: (file: File) => void, reject: (error: Error) => void) => {
        reject(new Error('NotFoundError'));
      },
    } as unknown as FileSystemFileEntry;
    const data = {
      items: [{ kind: 'file', webkitGetAsEntry: () => unreadable }],
      files: [built],
    } as unknown as DataTransfer;
    const set = await droppedFiles(data);
    expect(set.files).toEqual([{ path: 'notes.md', file: built }]);
  });
});

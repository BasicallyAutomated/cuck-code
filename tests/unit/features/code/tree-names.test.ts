/** The file tree's rules for a new name (src/features/code/views/tree-adds/names.ts). */
import { describe, expect, it } from 'vitest';
import { joinPath, newNameProblem, parentPath } from '../../../../src/features/code/views/tree-adds/names.ts';

const SIBLINGS = [
  { name: 'src', kind: 'dir' as const },
  { name: 'README.md', kind: 'file' as const },
];

describe('newNameProblem', () => {
  it('takes plain and nested names, and a path into a folder that is there', () => {
    expect(newNameProblem('notes.txt', SIBLINGS)).toBeNull();
    expect(newNameProblem('docs/plan/notes.md', SIBLINGS)).toBeNull();
    expect(newNameProblem('src/new.ts', SIBLINGS)).toBeNull();
    expect(newNameProblem('readme.md', SIBLINGS)).toBeNull(); // another name on a case-sensitive disk
  });

  it('refuses empty parts, dots, .git, a backslash, control characters, long names and taken names', () => {
    expect(newNameProblem('  ', SIBLINGS)).toBe('code.explorer.name.empty');
    expect(newNameProblem('a//b', SIBLINGS)).toBe('code.explorer.name.part');
    expect(newNameProblem('/abs', SIBLINGS)).toBe('code.explorer.name.part');
    expect(newNameProblem('../up', SIBLINGS)).toBe('code.explorer.name.part');
    expect(newNameProblem('a/./b', SIBLINGS)).toBe('code.explorer.name.part');
    expect(newNameProblem('lib/.GIT/hooks', SIBLINGS)).toBe('code.explorer.name.git');
    expect(newNameProblem('a\\b', SIBLINGS)).toBe('code.explorer.name.backslash');
    expect(newNameProblem('bell\u0007', SIBLINGS)).toBe('code.explorer.name.control');
    expect(newNameProblem('é'.repeat(128), SIBLINGS)).toBe('code.explorer.name.long'); // 256 bytes
    expect(newNameProblem('README.md', SIBLINGS)).toBe('code.explorer.name.taken');
    expect(newNameProblem('src', SIBLINGS)).toBe('code.explorer.name.taken');
    expect(newNameProblem('README.md/inner', SIBLINGS)).toBe('code.explorer.name.taken');
  });

  it('joins and splits root-relative paths', () => {
    expect(joinPath('.', 'a.md')).toBe('a.md');
    expect(joinPath('src', 'a.md')).toBe('src/a.md');
    expect(parentPath('a.md')).toBe('.');
    expect(parentPath('src/lib/a.md')).toBe('src/lib');
  });
});

describe('portable names', () => {
  it('refuses what Windows reads as .git or as something else', () => {
    for (const name of ['.git.', '.git ', 'GIT~1'])
      expect(newNameProblem(name, SIBLINGS), name).toBe('code.explorer.name.git');
    for (const name of ['a:b.txt', 'notes.', 'docs /a.md', 'aux.txt', 'CON', 'docs/nul']) {
      expect(newNameProblem(name, SIBLINGS), name).toBe('code.explorer.name.portable');
    }
    expect(newNameProblem('console.txt', SIBLINGS)).toBeNull();
  });
});

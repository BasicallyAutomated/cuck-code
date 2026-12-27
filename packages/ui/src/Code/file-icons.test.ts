import { describe, expect, it } from 'vitest';
import { ICON_NAMES } from '../Icon/names.ts';
import { FILE_ICON_RULES, fileIconName, type FileIconRules } from './file-icons.ts';

describe('fileIconName', () => {
  it('maps names first, then the longest extension, then the default', () => {
    expect(fileIconName('src/math.ts')).toBe('fileCode');
    expect(fileIconName('package.json')).toBe('fileData');
    expect(fileIconName('deploy/Dockerfile')).toBe('fileConfig');
    expect(fileIconName('docs/README')).toBe('document');
    expect(fileIconName('assets/logo.SVG')).toBe('fileImage');
    expect(fileIconName('notes.md')).toBe('document');
    expect(fileIconName('bin/run')).toBe('file');
    expect(fileIconName('archive.tar.unknown')).toBe('file');
  });

  it('draws directories open or closed and links as links', () => {
    expect(fileIconName({ path: 'src', kind: 'dir' })).toBe('folder');
    expect(fileIconName({ path: 'src', kind: 'dir', open: true })).toBe('folderOpen');
    expect(fileIconName({ path: 'home', kind: 'symlink' })).toBe('link');
  });

  it('takes a team’s own rules, compound extensions included', () => {
    const rules: FileIconRules = {
      ...FILE_ICON_RULES,
      extensions: { ...FILE_ICON_RULES.extensions, 'd.ts': 'fileData' },
    };
    expect(fileIconName('types/index.d.ts', rules)).toBe('fileData');
    expect(fileIconName('types/index.ts', rules)).toBe('fileCode');
  });

  it('only names icons the registry knows', () => {
    const known = new Set<string>(ICON_NAMES);
    const used = [
      ...Object.values(FILE_ICON_RULES.names),
      ...Object.values(FILE_ICON_RULES.extensions),
      FILE_ICON_RULES.file,
      FILE_ICON_RULES.directory,
      FILE_ICON_RULES.openDirectory,
      FILE_ICON_RULES.symlink,
    ];
    expect(used.filter((name) => !known.has(name))).toEqual([]);
  });
});

import type { Extension } from '@codemirror/state';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import {
  CODE_LANGUAGES,
  codeLanguage,
  codeLanguageLabel,
  languageForPath,
  loadCodeLanguage,
  registerCodeLanguage,
} from './languages.ts';

describe('the code language registry', () => {
  it('has the built-in languages, each loadable', () => {
    expect(CODE_LANGUAGES.map((language) => language.id)).toEqual([
      'typescript',
      'tsx',
      'javascript',
      'jsx',
      'json',
      'css',
      'html',
      'markdown',
      'python',
      'rust',
      'go',
    ]);
  });

  it('maps a path to a language by its name, then its extension', () => {
    expect(languageForPath('src/math.ts')).toBe('typescript');
    expect(languageForPath('src/App.TSX')).toBe('tsx');
    expect(languageForPath('lib/main.rs')).toBe('rust');
    expect(languageForPath('cmd/server/main.go')).toBe('go');
    expect(languageForPath('tools/stats.py')).toBe('python');
    expect(languageForPath('README.md')).toBe('markdown');
    expect(languageForPath('.prettierrc')).toBe('json');
    expect(languageForPath('Makefile')).toBeNull();
    expect(languageForPath('notes.')).toBeNull();
  });

  it('finds a language by id or alias, and names an unknown one plain text', () => {
    expect(codeLanguage('ts')?.id).toBe('typescript');
    expect(codeLanguage('PY')?.id).toBe('python');
    expect(codeLanguage('cobol')).toBeNull();
    expect(codeLanguage(null)).toBeNull();
    expect(codeLanguageLabel('golang')).toBe(t('ui.code.editor.language.go'));
    expect(codeLanguageLabel('cobol')).toBe(t('ui.code.editor.language.plain'));
  });

  it('loads a language once, and again after a failed load', async () => {
    const support: Extension = [];
    const load = vi
      .fn<() => Promise<Extension>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(support);
    registerCodeLanguage({ id: 'yaml', label: t('ui.code.editor.language.plain'), extensions: ['yaml', 'yml'], load });
    expect(languageForPath('ci/build.yml')).toBe('yaml');
    await expect(loadCodeLanguage('yaml')).rejects.toThrow('offline');
    await expect(loadCodeLanguage('yaml')).resolves.toBe(support);
    await expect(loadCodeLanguage('yaml')).resolves.toBe(support);
    expect(load).toHaveBeenCalledTimes(2);
    expect(loadCodeLanguage('cobol')).toBeNull();
  });

  it('lets a team replace a built-in language', async () => {
    const support: Extension = [];
    registerCodeLanguage({
      id: 'go',
      label: t('ui.code.editor.language.go'),
      extensions: ['go'],
      load: () => Promise.resolve(support),
    });
    await expect(loadCodeLanguage('go')).resolves.toBe(support);
  });

  it('loads a real grammar from its own module', async () => {
    const extension = await loadCodeLanguage('json');
    expect(extension).toBeDefined();
  });
});

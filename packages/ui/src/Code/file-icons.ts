/**
 * File-type icons: which semantic icon (packages/ui/src/Icon/names.ts) a file, directory or link draws in a FileTree, an
 * editor tab or a search result. One table, so a team adds a type (or swaps an icon) in one place: exact file names
 * first (`package.json`, `Dockerfile`), then extensions (the longest match: `.d.ts` before `.ts`), then the default.
 */
import type { IconName } from '../types.ts';

export interface FileIconRules {
  /** Whole file names, lower case (`dockerfile`, `.gitignore`). */
  readonly names: Readonly<Record<string, IconName>>;
  /** Extensions without the dot, lower case; compound ones too (`d.ts`). */
  readonly extensions: Readonly<Record<string, IconName>>;
  readonly file: IconName;
  readonly directory: IconName;
  readonly openDirectory: IconName;
  readonly symlink: IconName;
}

const CODE = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rs', 'go', 'rb', 'java', 'kt', 'swift'];
const MARKUP = [
  'html',
  'htm',
  'css',
  'scss',
  'sass',
  'less',
  'vue',
  'svelte',
  'c',
  'h',
  'cpp',
  'hpp',
  'cs',
  'php',
  'sh',
];
const DATA = ['json', 'jsonc', 'json5', 'yaml', 'yml', 'toml', 'xml', 'csv', 'lock', 'sql'];
const CONFIG = ['ini', 'cfg', 'conf', 'env', 'editorconfig', 'properties'];
const IMAGES = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico', 'bmp'];
const DOCS = ['md', 'mdx', 'markdown', 'txt', 'rst', 'adoc', 'pdf'];

const table = (extensions: readonly string[], icon: IconName): Record<string, IconName> =>
  Object.fromEntries(extensions.map((extension) => [extension, icon]));

export const FILE_ICON_RULES: FileIconRules = {
  names: {
    dockerfile: 'fileConfig',
    makefile: 'fileConfig',
    '.gitignore': 'fileConfig',
    '.gitattributes': 'fileConfig',
    '.npmrc': 'fileConfig',
    '.env': 'fileConfig',
    'package.json': 'fileData',
    license: 'document',
    readme: 'document',
  },
  extensions: {
    ...table(CODE, 'fileCode'),
    ...table(MARKUP, 'fileCode'),
    ...table(DATA, 'fileData'),
    ...table(CONFIG, 'fileConfig'),
    ...table(IMAGES, 'fileImage'),
    ...table(DOCS, 'document'),
  },
  file: 'file',
  directory: 'folder',
  openDirectory: 'folderOpen',
  symlink: 'link',
};

/** What fileIconName needs to know about an entry (a path alone is a file). */
export interface FileIconSubject {
  readonly path: string;
  readonly kind?: 'file' | 'dir' | 'symlink';
  /** Directories: drawn open. */
  readonly open?: boolean;
}

/** The icon for a path or an entry, by the rules (default FILE_ICON_RULES). */
export function fileIconName(subject: string | FileIconSubject, rules: FileIconRules = FILE_ICON_RULES): IconName {
  const entry = typeof subject === 'string' ? { path: subject } : subject;
  if (entry.kind === 'dir') return entry.open === true ? rules.openDirectory : rules.directory;
  if (entry.kind === 'symlink') return rules.symlink;
  const name = (entry.path.split('/').at(-1) ?? entry.path).toLowerCase();
  const byName = rules.names[name];
  if (byName !== undefined) return byName;
  // Every extension the name ends with, longest first: `a.d.ts` tries `d.ts`, then `ts`.
  const parts = name.split('.');
  for (let start = 1; start < parts.length; start += 1) {
    const icon = rules.extensions[parts.slice(start).join('.')];
    if (icon !== undefined) return icon;
  }
  return rules.file;
}

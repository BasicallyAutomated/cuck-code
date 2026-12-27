/**
 * The code language registry — which languages CodeEditor and DiffView highlight, how a file maps to one, and how
 * each loads. No CodeMirror code at the top level: a language's grammar is its own lazy chunk (./languages/<id>.ts),
 * loaded the first time an editor shows it, so a page that never opens Rust never downloads it.
 *
 * Built in: TypeScript (and TSX), JavaScript (and JSX), JSON, CSS, HTML, Markdown, Python, Rust, Go. A team adds or
 * replaces one with `registerCodeLanguage` (at startup, before the first editor mounts):
 *
 *   registerCodeLanguage({
 *     id: 'yaml', label: t('…'), extensions: ['yaml', 'yml'],
 *     load: () => import('./yaml-support.ts').then((module) => module.languageSupport()),
 *   });
 *
 * Ids are the Code API's `CodeFile.language` values (`typescript`, `json`, …); `aliases` accept other names for
 * the same language (`ts`, `py`).
 */
import type { Extension } from '@codemirror/state';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';

export interface CodeLanguageSpec {
  /** The id a CodeEditor's `language` names (`typescript`). */
  readonly id: string;
  /** Its name in the UI ("TypeScript"). */
  readonly label: CopyText;
  /** File extensions without the dot (`ts`, `mts`), lower case. */
  readonly extensions: readonly string[];
  /** Whole file names (`Dockerfile`), when the extension says nothing. */
  readonly filenames?: readonly string[];
  /** Other ids that mean this language (`ts`). */
  readonly aliases?: readonly string[];
  /** Loads the language's CodeMirror support (its parser, highlighting, indentation): a dynamic import. */
  readonly load: () => Promise<Extension>;
}

/**
 * The built-in languages, in the order a language picker lists them. `label` is a getter: text is read when it is
 * shown, never when this module loads (a host installs its strings adapter after import).
 */
export const CODE_LANGUAGES: readonly CodeLanguageSpec[] = [
  {
    id: 'typescript',
    get label() {
      return t('ui.code.editor.language.typescript');
    },
    extensions: ['ts', 'mts', 'cts'],
    aliases: ['ts'],
    load: () => import('./languages/typescript.ts').then((module) => module.languageSupport()),
  },
  {
    id: 'tsx',
    get label() {
      return t('ui.code.editor.language.tsx');
    },
    extensions: ['tsx'],
    aliases: ['typescriptreact'],
    load: () => import('./languages/tsx.ts').then((module) => module.languageSupport()),
  },
  {
    id: 'javascript',
    get label() {
      return t('ui.code.editor.language.javascript');
    },
    extensions: ['js', 'mjs', 'cjs'],
    aliases: ['js'],
    load: () => import('./languages/javascript.ts').then((module) => module.languageSupport()),
  },
  {
    id: 'jsx',
    get label() {
      return t('ui.code.editor.language.jsx');
    },
    extensions: ['jsx'],
    aliases: ['javascriptreact'],
    load: () => import('./languages/jsx.ts').then((module) => module.languageSupport()),
  },
  {
    id: 'json',
    get label() {
      return t('ui.code.editor.language.json');
    },
    extensions: ['json', 'jsonc', 'json5'],
    filenames: ['.prettierrc', '.eslintrc'],
    load: () => import('./languages/json.ts').then((module) => module.languageSupport()),
  },
  {
    id: 'css',
    get label() {
      return t('ui.code.editor.language.css');
    },
    extensions: ['css'],
    load: () => import('./languages/css.ts').then((module) => module.languageSupport()),
  },
  {
    id: 'html',
    get label() {
      return t('ui.code.editor.language.html');
    },
    extensions: ['html', 'htm'],
    load: () => import('./languages/html.ts').then((module) => module.languageSupport()),
  },
  {
    id: 'markdown',
    get label() {
      return t('ui.code.editor.language.markdown');
    },
    extensions: ['md', 'markdown', 'mdx'],
    aliases: ['md'],
    load: () => import('./languages/markdown.ts').then((module) => module.languageSupport()),
  },
  {
    id: 'python',
    get label() {
      return t('ui.code.editor.language.python');
    },
    extensions: ['py', 'pyi'],
    aliases: ['py'],
    load: () => import('./languages/python.ts').then((module) => module.languageSupport()),
  },
  {
    id: 'rust',
    get label() {
      return t('ui.code.editor.language.rust');
    },
    extensions: ['rs'],
    aliases: ['rs'],
    load: () => import('./languages/rust.ts').then((module) => module.languageSupport()),
  },
  {
    id: 'go',
    get label() {
      return t('ui.code.editor.language.go');
    },
    extensions: ['go'],
    aliases: ['golang'],
    load: () => import('./languages/go.ts').then((module) => module.languageSupport()),
  },
];

const byAlias = new Map<string, CodeLanguageSpec>();
const byExtension = new Map<string, CodeLanguageSpec>();
const byFilename = new Map<string, CodeLanguageSpec>();
/** One load per language (its support is shared by every editor showing it). */
const loads = new Map<string, Promise<Extension>>();

function add(spec: CodeLanguageSpec): void {
  loads.delete(spec.id);
  for (const alias of [spec.id, ...(spec.aliases ?? [])]) byAlias.set(alias.toLowerCase(), spec);
  for (const extension of spec.extensions) byExtension.set(extension.toLowerCase(), spec);
  for (const filename of spec.filenames ?? []) byFilename.set(filename, spec);
}

/**
 * The built-ins enter the registry on first use, not on import: the module stays free of top-level effects
 * (package.json `sideEffects`), so a page that never shows code drops it.
 */
let builtIns = false;
function ensureBuiltIns(): void {
  if (builtIns) return;
  builtIns = true;
  for (const spec of CODE_LANGUAGES) add(spec);
}

/** Adds a language, or replaces the one with the same id (and takes over its extensions and names). */
export function registerCodeLanguage(spec: CodeLanguageSpec): void {
  ensureBuiltIns();
  add(spec);
}

/** The registered language with this id or alias (null: none, so plain text). */
export function codeLanguage(id: string | null | undefined): CodeLanguageSpec | null {
  ensureBuiltIns();
  if (id === null || id === undefined || id === '') return null;
  return byAlias.get(id.toLowerCase()) ?? null;
}

/** The language id for a file path (by its name, then its extension), or null. */
export function languageForPath(path: string): string | null {
  ensureBuiltIns();
  const name = path.slice(path.lastIndexOf('/') + 1);
  const named = byFilename.get(name);
  if (named !== undefined) return named.id;
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return null;
  return byExtension.get(name.slice(dot + 1).toLowerCase())?.id ?? null;
}

/** A language's name for the UI ("TypeScript"); "Plain text" for none or an unknown id. */
export function codeLanguageLabel(id: string | null | undefined): CopyText {
  return codeLanguage(id)?.label ?? t('ui.code.editor.language.plain');
}

/** Loads a language's support once (null: no such language). A failed load is retried next time. */
export function loadCodeLanguage(id: string | null | undefined): Promise<Extension> | null {
  const spec = codeLanguage(id);
  if (spec === null) return null;
  let load = loads.get(spec.id);
  if (load === undefined) {
    load = spec.load().catch((error: unknown) => {
      loads.delete(spec.id);
      throw error;
    });
    loads.set(spec.id, load);
  }
  return load;
}

/**
 * Which language a file is, and how its symbols are read (docs/architecture/knowledge-systems.md › Symbols): by a
 * tree-sitter grammar (`@vscode/tree-sitter-wasm`'s prebuilt WASM, ./treesitter.ts) where one ships, else by the
 * regex fallback (./regex-fallback.ts), which finds definitions and imports but no calls.
 *
 * C files parse with the C++ grammar (the package ships no C grammar; C is close to a subset of what it accepts).
 * SQL, Prisma and the languages without a grammar here use the fallback only.
 */

/** A language this index knows; `null` for a file it reads as plain text. */
export type CodeLanguage =
  | 'typescript'
  | 'tsx'
  | 'javascript'
  | 'python'
  | 'rust'
  | 'go'
  | 'c'
  | 'cpp'
  | 'bash'
  | 'css'
  | 'java'
  | 'csharp'
  | 'sql'
  | 'prisma'
  | 'ruby'
  | 'php';

/** The `@vscode/tree-sitter-wasm` grammar file a language parses with (`tree-sitter-<name>.wasm`), or null. */
export const GRAMMAR_OF: Readonly<Record<CodeLanguage, string | null>> = {
  typescript: 'typescript',
  tsx: 'tsx',
  javascript: 'javascript',
  python: 'python',
  rust: 'rust',
  go: 'go',
  c: 'cpp',
  cpp: 'cpp',
  bash: 'bash',
  css: 'css',
  java: 'java',
  csharp: 'c-sharp',
  sql: null,
  prisma: null,
  ruby: 'ruby',
  php: 'php',
};

const BY_EXTENSION: Readonly<Record<string, CodeLanguage>> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  py: 'python',
  pyw: 'python',
  pyi: 'python',
  rs: 'rust',
  go: 'go',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  inl: 'cpp',
  sh: 'bash',
  bash: 'bash',
  css: 'css',
  java: 'java',
  cs: 'csharp',
  sql: 'sql',
  prisma: 'prisma',
  rb: 'ruby',
  php: 'php',
};

/** The language of a root-relative path, by its extension (`.d.ts` is TypeScript), or null. */
export function languageOf(path: string): CodeLanguage | null {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  return BY_EXTENSION[name.slice(dot + 1)] ?? null;
}

/** A header file of C or C++: its prototypes are its interface, so they count as definitions. */
export function isHeader(path: string): boolean {
  return /\.(h|hh|hpp|hxx|inl)$/i.test(path);
}

/** A test file by the usual conventions (`*.test.ts`, `*_test.go`, `test_*.py`, `tests/`). */
export function isTestPath(path: string): boolean {
  return (
    /(^|\/)(tests?|__tests__|spec)\//i.test(path) ||
    /\.(test|spec)\.[cm]?[jt]sx?$/i.test(path) ||
    /(^|\/)test_[^/]*\.py$/i.test(path) ||
    /_test\.(go|py)$/i.test(path)
  );
}

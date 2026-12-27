/**
 * Symbol and import extraction (A2.25): line-based and dependency-free, per language family. This is a map, not a
 * compiler: it finds the declarations a person would search by name and the imports that join modules, and it says
 * (`language: null`) when it does not know a file's language rather than guessing.
 */
import type { RepoImport, RepoSymbol, SymbolKind } from './types.ts';

export type Language = 'ts' | 'py' | 'rs' | 'go';

const EXTENSIONS: Readonly<Record<string, Language>> = {
  ts: 'ts',
  tsx: 'ts',
  mts: 'ts',
  cts: 'ts',
  js: 'ts',
  jsx: 'ts',
  mjs: 'ts',
  cjs: 'ts',
  py: 'py',
  rs: 'rs',
  go: 'go',
};

export function languageOf(path: string): Language | null {
  const dot = path.lastIndexOf('.');
  return dot < 0 ? null : (EXTENSIONS[path.slice(dot + 1).toLowerCase()] ?? null);
}

interface Rule {
  readonly pattern: RegExp;
  readonly kind: SymbolKind;
  /** Group 1 is the name; `exported` decides from the whole match. */
  readonly exported: (match: RegExpExecArray) => boolean;
}

const TS_RULES: readonly Rule[] = [
  {
    pattern: /^(export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/,
    kind: 'function',
    exported: (m) => m[1] !== undefined,
  },
  {
    pattern: /^(export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
    kind: 'class',
    exported: (m) => m[1] !== undefined,
  },
  {
    pattern: /^(export\s+)?(?:declare\s+)?interface\s+([A-Za-z_$][\w$]*)/,
    kind: 'interface',
    exported: (m) => m[1] !== undefined,
  },
  {
    pattern: /^(export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)\s*[<=]/,
    kind: 'type',
    exported: (m) => m[1] !== undefined,
  },
  {
    pattern: /^(export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/,
    kind: 'enum',
    exported: (m) => m[1] !== undefined,
  },
  {
    pattern: /^(export\s+)?(?:declare\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*[:=]/,
    kind: 'const',
    exported: (m) => m[1] !== undefined,
  },
];
const PY_RULES: readonly Rule[] = [
  { pattern: /^(?:async\s+)?def\s+([A-Za-z_]\w*)/, kind: 'function', exported: (m) => !(m[1] ?? '').startsWith('_') },
  { pattern: /^class\s+([A-Za-z_]\w*)/, kind: 'class', exported: (m) => !(m[1] ?? '').startsWith('_') },
];
const RS_RULES: readonly Rule[] = [
  {
    pattern: /^\s*(pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/,
    kind: 'function',
    exported: (m) => m[1] !== undefined,
  },
  {
    pattern: /^\s*(pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)/,
    kind: 'struct',
    exported: (m) => m[1] !== undefined,
  },
  { pattern: /^\s*(pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)/, kind: 'enum', exported: (m) => m[1] !== undefined },
  { pattern: /^\s*(pub(?:\([^)]*\))?\s+)?trait\s+([A-Za-z_]\w*)/, kind: 'trait', exported: (m) => m[1] !== undefined },
  { pattern: /^\s*(pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)/, kind: 'module', exported: (m) => m[1] !== undefined },
];
const GO_RULES: readonly Rule[] = [
  { pattern: /^func\s+(?:\([^)]*\)\s+)?([A-Za-z_]\w*)/, kind: 'function', exported: (m) => /^[A-Z]/.test(m[1] ?? '') },
  { pattern: /^type\s+([A-Za-z_]\w*)\s+struct\b/, kind: 'struct', exported: (m) => /^[A-Z]/.test(m[1] ?? '') },
  { pattern: /^type\s+([A-Za-z_]\w*)\s+interface\b/, kind: 'interface', exported: (m) => /^[A-Z]/.test(m[1] ?? '') },
];
const RULES: Readonly<Record<Language, readonly Rule[]>> = { ts: TS_RULES, py: PY_RULES, rs: RS_RULES, go: GO_RULES };

/** The name sits in the last capture group of each rule above (group 2 for TS and Rust, group 1 elsewhere). */
function nameOf(match: RegExpExecArray): string | null {
  for (let i = match.length - 1; i >= 1; i -= 1) {
    const value = match[i];
    if (value !== undefined && /^[A-Za-z_$][\w$]*$/.test(value) && value !== 'pub') return value;
  }
  return null;
}

export function extractSymbols(path: string, text: string, language: Language): readonly RepoSymbol[] {
  const out: RepoSymbol[] = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (line.length > 400) continue;
    for (const rule of RULES[language]) {
      const match = rule.pattern.exec(line);
      if (match === null) continue;
      const name = nameOf(match);
      if (name !== null) {
        out.push({ name, kind: rule.kind, path, line: index + 1, exported: rule.exported(match) });
      }
      break;
    }
  }
  return out;
}

const TS_IMPORTS: readonly RegExp[] = [
  /^\s*(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/,
  /^\s*\}\s*from\s+['"]([^'"]+)['"]/,
  /\bimport\(\s*['"]([^'"]+)['"]\s*\)/,
  /\brequire\(\s*['"]([^'"]+)['"]\s*\)/,
];
const PY_IMPORT = /^\s*from\s+(\.+[\w.]*)\s+import\b/;

/** The import specifiers a file names (unresolved; `resolve.ts` joins them to files). */
export function extractImports(
  text: string,
  language: Language,
): readonly { readonly line: number; readonly specifier: string }[] {
  const out: { line: number; specifier: string }[] = [];
  if (language !== 'ts' && language !== 'py') return out;
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (line.length > 400) continue;
    if (language === 'py') {
      const match = PY_IMPORT.exec(line);
      if (match?.[1] !== undefined) out.push({ line: index + 1, specifier: match[1] });
      continue;
    }
    for (const pattern of TS_IMPORTS) {
      const match = pattern.exec(line);
      if (match?.[1] !== undefined) {
        out.push({ line: index + 1, specifier: match[1] });
        break;
      }
    }
  }
  return out;
}

export type { RepoImport };

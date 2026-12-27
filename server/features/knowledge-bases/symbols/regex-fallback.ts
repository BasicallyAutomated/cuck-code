/**
 * Symbols without a parser (docs/architecture/knowledge-systems.md › Symbols): definitions by line patterns per
 * language family and imports only (no calls: a regex cannot tell a call from a mention). Used for languages with no
 * grammar here (SQL, Prisma), and whenever tree-sitter declines a file (too big, too slow, a grammar that will not
 * load). Chunks still break at the definitions found, so the fallback stays close to cAST's boundaries.
 */
import type { SymbolKind } from '../../../../src/api/contract/knowledge-index.ts';
import { castChunks, type ChunkUnit } from './cast.ts';
import type { CodeLanguage } from './languages.ts';
import { SIGNATURE_CHARS, type ExtractedImport, type ExtractedSymbol, type FileAnalysis } from './types.ts';

interface DefPattern {
  readonly pattern: RegExp;
  readonly kind: SymbolKind;
  /** Exported when the match's group `exp` is set (or always, for header-like languages). */
  readonly exportedAlways?: boolean;
}

const JS: readonly DefPattern[] = [
  {
    pattern: /^(?<exp>export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+(?<name>[A-Za-z_$][\w$]*)/,
    kind: 'function',
  },
  { pattern: /^(?<exp>export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+(?<name>[A-Za-z_$][\w$]*)/, kind: 'class' },
  { pattern: /^(?<exp>export\s+)?interface\s+(?<name>[A-Za-z_$][\w$]*)/, kind: 'interface' },
  { pattern: /^(?<exp>export\s+)?type\s+(?<name>[A-Za-z_$][\w$]*)\s*[=<]/, kind: 'type' },
  { pattern: /^(?<exp>export\s+)?(?:const\s+)?enum\s+(?<name>[A-Za-z_$][\w$]*)/, kind: 'enum' },
  {
    pattern:
      /^(?<exp>export\s+)?const\s+(?<name>[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/,
    kind: 'function',
  },
  { pattern: /^(?<exp>export\s+)?const\s+(?<name>[A-Za-z_$][\w$]*)/, kind: 'const' },
];

const PATTERNS: Partial<Record<CodeLanguage, readonly DefPattern[]>> = {
  typescript: JS,
  tsx: JS,
  javascript: JS,
  python: [
    { pattern: /^(?<exp>)class\s+(?<name>[A-Za-z_]\w*)/, kind: 'class' },
    { pattern: /^(?<exp>)(?:async\s+)?def\s+(?<name>[A-Za-z_]\w*)/, kind: 'function' },
    { pattern: /^\s+(?<exp>)(?:async\s+)?def\s+(?<name>[A-Za-z_]\w*)/, kind: 'method' },
  ],
  rust: [
    { pattern: /^\s*(?<exp>pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+(?<name>\w+)/, kind: 'function' },
    { pattern: /^\s*(?<exp>pub(?:\([^)]*\))?\s+)?struct\s+(?<name>\w+)/, kind: 'struct' },
    { pattern: /^\s*(?<exp>pub(?:\([^)]*\))?\s+)?enum\s+(?<name>\w+)/, kind: 'enum' },
    { pattern: /^\s*(?<exp>pub(?:\([^)]*\))?\s+)?trait\s+(?<name>\w+)/, kind: 'trait' },
    { pattern: /^\s*(?<exp>)impl(?:<[^>]*>)?\s+(?:[\w:]+\s+for\s+)?(?<name>\w+)/, kind: 'impl' },
    { pattern: /^\s*(?<exp>pub(?:\([^)]*\))?\s+)?mod\s+(?<name>\w+)/, kind: 'module' },
  ],
  go: [
    { pattern: /^(?<exp>)func\s+(?:\([^)]*\)\s*)?(?<name>\w+)/, kind: 'function' },
    { pattern: /^(?<exp>)type\s+(?<name>\w+)\s+struct\b/, kind: 'struct' },
    { pattern: /^(?<exp>)type\s+(?<name>\w+)\s+interface\b/, kind: 'interface' },
    { pattern: /^(?<exp>)type\s+(?<name>\w+)/, kind: 'type' },
  ],
  c: [
    { pattern: /^(?<exp>)(?:typedef\s+)?struct\s+(?<name>\w+)\s*\{/, kind: 'struct', exportedAlways: true },
    { pattern: /^(?<exp>)#define\s+(?<name>[A-Za-z_]\w*)/, kind: 'macro', exportedAlways: true },
    {
      pattern: /^(?<exp>)[A-Za-z_][\w\s*&:<>,]*?\b(?<name>[A-Za-z_]\w*)\s*\([^;]*\)\s*(?:const\s*)?\{?\s*$/,
      kind: 'function',
      exportedAlways: true,
    },
  ],
  cpp: [
    {
      pattern: /^(?<exp>)(?:template\s*<[^>]*>\s*)?class\s+(?:\w+\s+)?(?<name>\w+)\s*(?:final\s*)?[:{]/,
      kind: 'class',
      exportedAlways: true,
    },
    { pattern: /^(?<exp>)(?:typedef\s+)?struct\s+(?<name>\w+)\s*[:{]/, kind: 'struct', exportedAlways: true },
    { pattern: /^(?<exp>)namespace\s+(?<name>[\w:]+)\s*\{/, kind: 'namespace', exportedAlways: true },
    { pattern: /^(?<exp>)#define\s+(?<name>[A-Za-z_]\w*)/, kind: 'macro', exportedAlways: true },
    {
      pattern:
        /^(?<exp>)[A-Za-z_][\w\s*&:<>,]*?\b(?<name>[A-Za-z_][\w:~]*)\s*\([^;]*\)\s*(?:const\s*)?(?:override\s*)?\{?\s*$/,
      kind: 'function',
      exportedAlways: true,
    },
  ],
  bash: [
    {
      pattern: /^(?<exp>)(?:function\s+)?(?<name>[A-Za-z_][\w-]*)\s*\(\)\s*\{?/,
      kind: 'function',
      exportedAlways: true,
    },
  ],
  java: [
    { pattern: /^\s*(?<exp>public\s+)?(?:abstract\s+|final\s+|static\s+)*class\s+(?<name>\w+)/, kind: 'class' },
    { pattern: /^\s*(?<exp>public\s+)?interface\s+(?<name>\w+)/, kind: 'interface' },
    { pattern: /^\s*(?<exp>public\s+)?enum\s+(?<name>\w+)/, kind: 'enum' },
  ],
  csharp: [
    {
      pattern: /^\s*(?<exp>public\s+)?(?:abstract\s+|sealed\s+|static\s+|partial\s+)*class\s+(?<name>\w+)/,
      kind: 'class',
    },
    { pattern: /^\s*(?<exp>public\s+)?interface\s+(?<name>\w+)/, kind: 'interface' },
    { pattern: /^\s*(?<exp>)namespace\s+(?<name>[\w.]+)/, kind: 'namespace' },
  ],
  sql: [
    {
      pattern: /^\s*(?<exp>)create\s+(?:virtual\s+)?table\s+(?:if\s+not\s+exists\s+)?["`]?(?<name>[\w.]+)/i,
      kind: 'table',
      exportedAlways: true,
    },
    {
      pattern:
        /^\s*(?<exp>)create\s+(?:or\s+replace\s+)?(?:materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?["`]?(?<name>[\w.]+)/i,
      kind: 'table',
      exportedAlways: true,
    },
    {
      pattern: /^\s*(?<exp>)create\s+(?:unique\s+)?index\s+(?:if\s+not\s+exists\s+)?["`]?(?<name>[\w.]+)/i,
      kind: 'other',
      exportedAlways: true,
    },
    {
      pattern: /^\s*(?<exp>)create\s+(?:or\s+replace\s+)?function\s+(?<name>[\w.]+)/i,
      kind: 'function',
      exportedAlways: true,
    },
  ],
  prisma: [
    { pattern: /^(?<exp>)model\s+(?<name>\w+)\s*\{/, kind: 'table', exportedAlways: true },
    { pattern: /^(?<exp>)enum\s+(?<name>\w+)\s*\{/, kind: 'enum', exportedAlways: true },
    { pattern: /^(?<exp>)view\s+(?<name>\w+)\s*\{/, kind: 'table', exportedAlways: true },
  ],
  ruby: [
    { pattern: /^\s*(?<exp>)class\s+(?<name>[\w:]+)/, kind: 'class', exportedAlways: true },
    { pattern: /^\s*(?<exp>)module\s+(?<name>[\w:]+)/, kind: 'module', exportedAlways: true },
    { pattern: /^\s*(?<exp>)def\s+(?:self\.)?(?<name>[\w?!]+)/, kind: 'method', exportedAlways: true },
  ],
  php: [
    { pattern: /^\s*(?<exp>)(?:abstract\s+|final\s+)?class\s+(?<name>\w+)/, kind: 'class', exportedAlways: true },
    {
      pattern: /^\s*(?<exp>)(?:public\s+|private\s+|protected\s+|static\s+)*function\s+(?<name>\w+)/,
      kind: 'function',
      exportedAlways: true,
    },
  ],
};

const IMPORTS: readonly {
  readonly pattern: RegExp;
  readonly kind: ExtractedImport['kind'];
  readonly system?: boolean;
}[] = [
  { pattern: /^\s*import\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"](?<spec>[^'"]+)['"]/, kind: 'import' },
  { pattern: /^\s*export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+['"](?<spec>[^'"]+)['"]/, kind: 'import' },
  { pattern: /\brequire\(\s*['"](?<spec>[^'"]+)['"]\s*\)/, kind: 'require' },
  { pattern: /^\s*from\s+(?<spec>\.*[\w.]*)\s+import\b/, kind: 'import' },
  { pattern: /^\s*import\s+(?<spec>[A-Za-z_][\w.]*)\s*(?:as\s+\w+)?\s*$/, kind: 'import' },
  { pattern: /^\s*#\s*include\s+"(?<spec>[^"]+)"/, kind: 'include' },
  { pattern: /^\s*#\s*include\s+<(?<spec>[^>]+)>/, kind: 'include', system: true },
  { pattern: /^\s*(?:pub\s+)?use\s+(?<spec>[\w:{}, *]+);/, kind: 'use' },
  { pattern: /^\s*(?:pub\s+)?mod\s+(?<spec>\w+)\s*;/, kind: 'mod' },
];

/** Definitions and imports by pattern; chunks cut at the definitions found. */
export function analyzeWithRegex(text: string, language: CodeLanguage): FileAnalysis {
  const lines = text.split('\n');
  const patterns = PATTERNS[language] ?? [];
  const symbols: ExtractedSymbol[] = [];
  const imports: ExtractedImport[] = [];
  const starts: { line: number; symbol: number }[] = [];
  let currentClass: { index: number; indent: number } | null = null;
  for (const [index, line] of lines.entries()) {
    const lineNo = index + 1;
    for (const rule of IMPORTS) {
      const spec = rule.pattern.exec(line)?.groups?.['spec'];
      if (spec !== undefined) {
        imports.push({ spec: spec.trim(), kind: rule.kind, names: [], system: rule.system ?? false, line: lineNo });
        break;
      }
    }
    for (const rule of patterns) {
      const match = rule.pattern.exec(line);
      const name = match?.groups?.['name'];
      if (match === null || name === undefined) continue;
      const indent = /^\s*/.exec(line)?.[0].length ?? 0;
      if (currentClass !== null && indent <= currentClass.indent) currentClass = null;
      const parent = rule.kind === 'method' && currentClass !== null ? currentClass.index : null;
      const parentName = parent === null ? null : symbols[parent]?.qualifiedName;
      const kind: SymbolKind = rule.kind === 'method' && parent === null ? 'function' : rule.kind;
      const symbolIndex = symbols.length;
      symbols.push({
        name,
        qualifiedName: parentName === null || parentName === undefined ? name : `${parentName}.${name}`,
        kind: language === 'python' && name.startsWith('test_') ? 'test' : kind,
        signature: line.trim().slice(0, SIGNATURE_CHARS) || null,
        doc: null,
        startLine: lineNo,
        endLine: lineNo,
        exported: rule.exportedAlways === true || (match.groups?.['exp'] ?? '') !== '' || language === 'python',
        parent,
      });
      if (kind === 'class') currentClass = { index: symbolIndex, indent };
      if (parent === null) starts.push({ line: lineNo, symbol: symbolIndex });
      break;
    }
  }
  // A top-level definition runs to the line before the next one; chunks cut there. A final newline is not a line.
  const lastLine = text.endsWith('\n') ? lines.length - 1 : lines.length;
  const units: ChunkUnit[] = starts.map((start, i) => {
    const end = Math.max(start.line, (starts[i + 1]?.line ?? lastLine + 1) - 1);
    const symbol = symbols[start.symbol];
    if (symbol !== undefined) symbols[start.symbol] = { ...symbol, endLine: Math.max(symbol.endLine, end) };
    return { startLine: start.line, endLine: end, symbol: start.symbol, scopeName: null, children: () => [] };
  });
  return {
    language,
    analyzer: `regex:${language}`,
    fallback: true,
    symbols,
    imports,
    refs: [],
    chunks: castChunks(text, units),
  };
}

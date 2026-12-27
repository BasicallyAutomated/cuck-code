/**
 * What a chunk is indexed as (docs/architecture/knowledge-index.md › Chunks): a deterministic header (path, language,
 * kind, scope, imports) before the raw slice — a zero-cost form of contextual retrieval — and the FTS5
 * columns (path segments, symbols, split identifiers, heading, system tokens, body). Identifiers are split so a query
 * for `user name` finds `getUserName` and one for `getusername` finds it too; the words are never stemmed.
 */
import { createHash } from 'node:crypto';
import type { KnowledgeFileKind } from '../../../../src/api/contract/index.ts';

export interface ChunkHeaderInput {
  readonly path: string;
  readonly language: string | null;
  readonly kind: KnowledgeFileKind;
  readonly headingPath: string | null;
  readonly imports: readonly string[];
}

/** At most this many import specifiers in a header. */
const HEADER_IMPORTS = 12;

/**
 * The header is made from the file's own content and path only, so the same file always hashes the same (the
 * embedding key, `contentHashOf`). The file's systems are NOT in it: the systems lane tags a file after its first
 * write, so a header that named them changed at the file's next analysis though the file had not, and every such
 * chunk was embedded again (a full re-index re-sent 12 of 14 chunks: verify-embed-incremental). Systems reach
 * search through the FTS `systems` column and the scope filter instead.
 */
export function chunkHeader(input: ChunkHeaderInput): string {
  const lines = [`path: ${input.path} · ${input.language ?? 'text'} · ${input.kind}`];
  if (input.headingPath !== null && input.headingPath !== '') lines.push(`scope: ${input.headingPath}`);
  if (input.imports.length > 0) lines.push(`imports: ${input.imports.slice(0, HEADER_IMPORTS).join(', ')}`);
  return lines.join('\n');
}

/** The header, a blank line, then the slice: what words and vectors index. */
export function indexTextOf(header: string, text: string): string {
  return `${header}\n\n${text}`;
}

export function contentHashOf(indexText: string): string {
  return createHash('sha256').update(indexText).digest('hex');
}

/** `getUserName` → [get, user, name], `HTTPServer2` → [http, server, 2], `snake_case-kebab` → [snake, case, kebab]. */
export function identifierParts(word: string): string[] {
  return word
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([A-Za-z])([0-9])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part !== '')
    .map((part) => part.toLowerCase());
}

const IDENTIFIER = /[A-Za-z_$][A-Za-z0-9_$]*(?:[-.][A-Za-z_$][A-Za-z0-9_$]*)*/g;

/**
 * The FTS `ident` column: every identifier-shaped word of the text that has parts (camelCase, snake_case,
 * kebab-case), as its parts and its joined lower-case form. Plain words are already in the body.
 */
export function identColumn(text: string, maxWords = 4_000): string {
  const out = new Set<string>();
  for (const match of text.matchAll(IDENTIFIER)) {
    const word = match[0];
    const parts = identifierParts(word);
    if (parts.length < 2) continue;
    for (const part of parts) out.add(part);
    out.add(parts.join(''));
    if (out.size >= maxWords) break;
  }
  return [...out].join(' ');
}

/** The FTS `path` column: the path's segments and their identifier parts (`apps server src cost tracking service ts`). */
export function pathColumn(filePath: string): string {
  const out: string[] = [];
  for (const segment of filePath.split('/')) {
    for (const piece of segment.split('.')) {
      const parts = identifierParts(piece);
      out.push(...parts);
      if (parts.length > 1) out.push(parts.join(''));
    }
  }
  return out.join(' ');
}

/**
 * One FTS token per system key, without loss: `sys_` then the key, `a`–`z` and `0`–`9` kept and every other character
 * (`-`, `.`, `:`, `_`, a capital) written as `_<hex code>_`, so two keys never share a token (`a-b` → `sys_a_2d_b`,
 * `a_b` → `sys_a_5f_b`, `plugin:tabletop` → `sys_plugin_3a_tabletop`). The tokenizer keeps `_` inside a token and
 * folds case, which is why a capital is encoded too.
 */
export function systemToken(key: string): string {
  let out = 'sys_';
  for (const char of key) {
    out += /[a-z0-9]/.test(char) ? char : `_${(char.codePointAt(0) ?? 0).toString(16)}_`;
  }
  return out;
}

export function systemsColumn(keys: readonly string[]): string {
  return keys.map(systemToken).join(' ');
}

/** The FTS token every chunk of a base carries in its `systems` column (`kb_<id without dashes>`). */
export function baseToken(baseId: string): string {
  return `kb_${baseId.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
}

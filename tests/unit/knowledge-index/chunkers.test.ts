/**
 * The project index's chunkers (server/features/knowledge-bases/index): every non-blank line of a file lands in
 * exactly one chunk with its exact line range, chunks stay near the size bound, Markdown sections carry their heading
 * path, and structured files keep a top-level key's lines together.
 */
import { describe, expect, it } from 'vitest';
import { analyzerFor, CHUNK_CHARS } from '../../../server/features/knowledge-bases/index/analyzers.ts';
import { chunkLines, weight } from '../../../server/features/knowledge-bases/index/chunk-lines.ts';
import { chunkMarkdown, chunkStructured } from '../../../server/features/knowledge-bases/index/chunk-prose.ts';

const covered = (text: string, chunks: readonly { startLine: number; endLine: number; text: string }[]) => {
  const lines = text.split('\n');
  for (const chunk of chunks) {
    const slice = lines.slice(chunk.startLine - 1, chunk.endLine).join('\n');
    expect(slice).toBe(chunk.text);
  }
  const seen = new Set<number>();
  for (const chunk of chunks) for (let n = chunk.startLine; n <= chunk.endLine; n += 1) seen.add(n);
  lines.forEach((line, index) => {
    if (line.trim() !== '') expect(seen.has(index + 1), `line ${String(index + 1)}`).toBe(true);
  });
};

describe('lines', () => {
  it('merges blank-line blocks up to the bound and keeps exact line ranges', () => {
    const block = (n: number) =>
      Array.from({ length: 6 }, (_, i) => `const value${String(n)}_${String(i)} = compute(${String(i)});`).join('\n');
    const text = Array.from({ length: 40 }, (_, n) => block(n)).join('\n\n');
    const chunks = chunkLines(text, CHUNK_CHARS);
    expect(chunks.length).toBeGreaterThan(3);
    for (const chunk of chunks) expect(weight(chunk.text)).toBeLessThanOrEqual(CHUNK_CHARS);
    covered(text, chunks);
  });

  it('splits an oversize block at line ends, and a huge single line into pieces', () => {
    const big = Array.from({ length: 400 }, (_, i) => `row ${String(i)} ${'x'.repeat(30)}`).join('\n');
    const chunks = chunkLines(big, CHUNK_CHARS);
    expect(chunks.length).toBeGreaterThan(5);
    covered(big, chunks);
    const minified = 'a'.repeat(50_000);
    const pieces = chunkLines(minified, CHUNK_CHARS);
    expect(pieces.length).toBeGreaterThan(10);
    expect(pieces.every((chunk) => chunk.startLine === 1 && chunk.endLine === 1)).toBe(true);
    expect(pieces.map((chunk) => chunk.text).join('')).toBe(minified);
  });
});

describe('markdown', () => {
  it('cuts by headings with their path, ignoring headings inside code fences', () => {
    const text = [
      '# Guide',
      'Intro text that is long enough to stand as its own section here.',
      '## Uploads',
      'Uploads go through the chunked path, eight mebibytes each, under every ceiling.',
      '```',
      '# not a heading',
      '```',
      '### Limits',
      'The business limit and the personal limit are the only two storage limits there are.',
      '## Sessions',
      'Session lifetime is configurable per tier, with an idle timeout carried on the token.',
    ].join('\n');
    const chunks = chunkMarkdown(text, CHUNK_CHARS);
    expect(chunks.map((chunk) => chunk.headingPath)).toEqual([
      'Guide',
      'Guide › Uploads',
      'Guide › Uploads › Limits',
      'Guide › Sessions',
    ]);
    expect(chunks[1]?.text).toContain('# not a heading');
    covered(text, chunks);
  });

  it('carries a heading with nothing under it into the next section', () => {
    const text = ['# Top', '## Empty', '## Full', 'A body that is long enough to be a section of its own.'].join('\n');
    const chunks = chunkMarkdown(text, CHUNK_CHARS);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.startLine).toBe(1);
    covered(text, chunks);
  });
});

describe('structured', () => {
  it('keeps each top-level JSON key together', () => {
    const text = JSON.stringify(
      { name: 'x', scripts: { build: 'vite build', test: 'vitest' }, dependencies: { react: '19.0.0' } },
      null,
      2,
    );
    const chunks = chunkStructured(text, 60);
    const scripts = chunks.find((chunk) => chunk.text.includes('"scripts"'));
    expect(scripts?.text).toContain('vitest');
    covered(text, chunks);
  });

  it('routes files to the right analyzer', () => {
    expect(analyzerFor({ path: 'docs/a.md', language: null, kind: 'doc' }).id).toBe('markdown');
    expect(analyzerFor({ path: 'package.json', language: null, kind: 'config' }).id).toBe('structured');
    // A code file of a known language goes to the code analyzer (tree-sitter, A5.39); anything else still to lines.
    expect(analyzerFor({ path: 'src/a.ts', language: 'typescript', kind: 'code' }).id).toBe('code');
    expect(analyzerFor({ path: 'Makefile', language: null, kind: 'code' }).id).toBe('lines');
  });
});

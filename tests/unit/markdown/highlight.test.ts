/** Highlighting: every bundled grammar's output lands on the brand's syn-* vocabulary; line chunking. */
import { describe, expect, it } from 'vitest';
import { SYNTAX_SCOPES, syntaxClass } from '../../../brand/syntax-scopes.ts';
import {
  highlightSegments,
  listGrammars,
  segmentsToHast,
  splitSegmentsByLines,
} from '../../../src/workers/markdown/highlight.ts';

const SAMPLE = [
  '#include <stdio.h>',
  'import os, sys',
  'package main',
  '<div class="x" id=\'y\'>text &amp; more</div>',
  'function f(a, b = 2) { return a + b * 3.5; } // comment',
  'class Foo extends Bar implements Baz { private x: number = 0x1F; }',
  'SELECT name, COUNT(*) FROM users WHERE id = 1 -- note',
  'let s = "string with \\"escape\\"" + `template ${x}`;',
  '@decorator',
  'def g(self, *args, **kw):',
  '    """doc"""',
  '  key: value # yaml comment',
  '[section]',
  '+ added line',
  '- removed line',
  '$var = @(1, 2); fn main() -> Result<(), Error> { println!("{}", 42); }',
  '.selector:hover > a::before { color: #fff; margin: 0 auto !important; }',
  'if [ -f "$FILE" ]; then echo "ok"; fi',
].join('\n');

const OURS = new Set<string>(SYNTAX_SCOPES.map(syntaxClass));

describe('highlightSegments', () => {
  it('bundles the common grammar set', () => {
    expect(listGrammars().length).toBeGreaterThanOrEqual(30);
  });

  it.each(listGrammars())('maps %s onto syn-* scopes only, keeping the text intact', (language) => {
    const segments = highlightSegments(SAMPLE, language);
    expect(segments.map((segment) => segment.text).join('')).toBe(SAMPLE);
    for (const node of segmentsToHast(segments)) {
      if (node.type !== 'element') continue;
      for (const token of node.properties.className ?? []) expect(OURS.has(token), token).toBe(true);
    }
  });

  it('returns plain text for unknown grammars and empty input', () => {
    expect(highlightSegments('x = 1', 'nope')).toEqual([{ text: 'x = 1', scope: undefined }]);
    expect(highlightSegments('', 'js')).toEqual([]);
  });
});

describe('splitSegmentsByLines', () => {
  it('cuts after every n complete lines without losing or moving text', () => {
    const code = Array.from({ length: 70 }, (_, i) => `const v${String(i)} = "${String(i)}";`).join('\n') + '\n';
    const chunks = splitSegmentsByLines(highlightSegments(code, 'js'), 32);
    const texts = chunks.map((chunk) => chunk.map((segment) => segment.text).join(''));
    expect(texts.join('')).toBe(code);
    expect(texts.map((text) => text.split('\n').length - 1)).toEqual([32, 32, 6]);
  });

  it('returns one empty chunk for empty code and no trailing empty chunk', () => {
    expect(splitSegmentsByLines([], 32)).toEqual([[]]);
    const exact = 'a\n'.repeat(32);
    expect(splitSegmentsByLines([{ text: exact, scope: undefined }], 32)).toHaveLength(1);
  });
});

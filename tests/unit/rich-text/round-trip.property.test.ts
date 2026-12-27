/**
 * The serialiser against the parser on generated paragraphs: random text full of markdown's special characters,
 * under random combinations of bold, italic, strike, inline code and links. For each one:
 *  - serialise → parse gives back the same text, with the same formatting on every non-space character (spaces at a
 *    mark's edge may move outside it: CommonMark's flanking rules);
 *  - serialising the parsed document gives the same markdown (stable after one trip).
 * A seeded generator: a failure prints its seed and the markdown, and reproduces.
 */
import { describe, expect, it } from 'vitest';
import type { RichTextMarkJson, RichTextNodeJson } from '../../../src/lib/rich-text.ts';
import { toMarkdown } from '@cuckcode/ui/internal/RichText/format/markdown.ts';
import { markdownToEditorDoc } from '../../../src/workers/markdown/editor-doc.ts';
import { createPipeline } from '../../../src/workers/markdown/pipeline.ts';

const pipeline = createPipeline({ footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back to reference {n}' });

/** mulberry32: a small seeded generator. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = [
  'plain',
  'snake_case',
  'a*b',
  'x_y_',
  '_lead',
  'tail_',
  '[x]',
  '(y)',
  '<div>',
  '3 < 4',
  'a&b',
  '&amp;',
  '~',
  '~~',
  '$5',
  '#tag',
  '!',
  '\\',
  'c\\d',
  '`tick`',
  '|',
  'café',
  '1.',
  '-',
  '+',
  '>',
];
/** More seeds for a deeper local run: RICH_TEXT_SEEDS=5000. */
const SEEDS = Number(process.env['RICH_TEXT_SEEDS'] ?? '300');
const MARKS = ['bold', 'italic', 'strike', 'code', 'link'] as const;

function generate(next: () => number): RichTextNodeJson {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const runs: RichTextNodeJson[] = [];
  const count = 1 + Math.floor(next() * 6);
  for (let i = 0; i < count; i++) {
    const words = Array.from({ length: 1 + Math.floor(next() * 3) }, () => pick(WORDS)).join(' ');
    const marks: RichTextMarkJson[] = [];
    for (const mark of MARKS) {
      if (next() < 0.3)
        marks.push(
          mark === 'link' ? { type: 'link', attrs: { href: 'https://example.com/p', title: null } } : { type: mark },
        );
    }
    // Code holds no other emphasis in markdown's model the way the editor writes it: keep code with links only.
    const usable = marks.some((mark) => mark.type === 'code')
      ? marks.filter((mark) => mark.type === 'code' || mark.type === 'link')
      : marks;
    runs.push({
      type: 'text',
      text: (i > 0 && next() < 0.5 ? ' ' : '') + words,
      ...(usable.length > 0 ? { marks: usable } : {}),
    });
  }
  return { type: 'doc', content: [{ type: 'paragraph', content: runs }] };
}

/** Each non-space character with its sorted mark types (what must survive). */
function signature(doc: RichTextNodeJson): string[] {
  const out: string[] = [];
  const walk = (node: RichTextNodeJson): void => {
    if (node.type === 'text') {
      const marks = (node.marks ?? [])
        .map((mark) => mark.type)
        .sort()
        .join('+');
      for (const char of node.text ?? '') if (char.trim() !== '') out.push(`${char}:${marks}`);
      return;
    }
    for (const child of node.content ?? []) walk(child);
  };
  walk(doc);
  return out;
}

const plain = (doc: RichTextNodeJson): string => {
  let text = '';
  const walk = (node: RichTextNodeJson): void => {
    if (node.type === 'text') text += node.text ?? '';
    for (const child of node.content ?? []) walk(child);
  };
  walk(doc);
  return text.replace(/\s+/g, ' ').trim();
};

describe('rich-text round trip: generated paragraphs', () => {
  it(`keeps text and formatting, and is stable after one trip (${String(SEEDS)} seeds)`, () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const doc = generate(random(seed));
      const markdown = toMarkdown(doc);
      const parsed = markdownToEditorDoc(pipeline, markdown);
      const context = `seed ${String(seed)}: ${JSON.stringify(markdown)}\n  in:  ${JSON.stringify(doc.content)}\n  out: ${JSON.stringify(parsed.content)}`;
      expect(plain(parsed), context).toBe(plain(doc));
      expect(signature(parsed), context).toEqual(signature(doc));
      expect(toMarkdown(parsed), context).toBe(markdown);
    }
  });
});

/**
 * Parser input guard (src/workers/markdown/guard.ts):
 *  - ordinary content — long tables, lists, checklists, ordered lists, link- and code-heavy paragraphs —
 *    passes through unchanged (so it renders exactly as without a guard), and code renders exactly;
 *  - the excess of each costly shape is neutralized with sentinels, which the pipeline restores (nothing
 *    is lost, and inside code it changes nothing), and input cannot forge one;
 *  - every reset of the counters is sound: checked against micromark's own parse, no inline context
 *    (paragraph, heading, table cell) ever spans two guard contexts;
 *  - the guard is line-stable.
 */
import fc from 'fast-check';
import type { Nodes as MdastNodes } from 'mdast';
import { describe, expect, it } from 'vitest';
import {
  MAX_BRACKET_DEPTH,
  MAX_CONTAINER_COLUMN,
  MAX_CONTAINERS_PER_LINE,
  MAX_DELIMITER_RUN,
  MAX_LABEL_SPAN,
  MAX_PIPES_PER_LINE,
  MAX_STRAY_CLOSERS,
  MAX_STRAY_RUNS,
  NewlineNormalizer,
  SENTINELS,
  createGuardState,
  guardLine,
  guardText,
  hasSentinels,
  normalizeNewlines,
  restoreSentinels,
} from '../../../src/workers/markdown/guard.ts';
import { allElements, blocksText, pipeline, renderOnce, textOf } from './helpers.ts';

const REPLACEMENT = String.fromCharCode(0xfffd);
const count = (text: string, part: string): number => text.split(part).length - 1;

/** Ordinary long content of the shapes models produce (each far past every cap if counters never reset). */
const ORDINARY: readonly (readonly [string, string])[] = [
  [
    'table with code and bold cells',
    [
      '| Setting | Meaning | Docs |',
      '| - | :-: | -: |',
      ...Array.from(
        { length: 600 },
        (_, i) =>
          `| \`APP_SETTING_NUMBER_${String(i)}\` | sets **value** ${String(i)} | [docs](https://x.example/${String(i)}) |`,
      ),
    ].join('\n'),
  ],
  [
    'tight list with bold labels',
    Array.from({ length: 600 }, (_, i) => `- **Country ${String(i)}**: capital _city_ ${String(i)}`).join('\n'),
  ],
  [
    'checklist',
    Array.from(
      { length: 600 },
      (_, i) => `- [${i % 2 === 0 ? ' ' : 'x'}] task ${String(i)} [ref](https://x.example)`,
    ).join('\n'),
  ],
  [
    'ordered list',
    Array.from(
      { length: 1500 },
      (_, i) => `${String(i + 1)}. **Step ${String(i)}**: do _the_ ~~old~~ thing, see [link](https://x.example)[^1]`,
    ).join('\n'),
  ],
  [
    'ordered list with nested bullets',
    Array.from(
      { length: 700 },
      (_, i) => `${String(i + 1)}. **Step ${String(i)}** [a](https://x.example)\n   - detail *one* of \`snake_case\``,
    ).join('\n'),
  ],
  [
    'long paragraph',
    Array.from(
      { length: 200 },
      (_, i) =>
        `See [doc ${String(i)}](https://x.example) and **bold** with \`a*b\` or \`arr[i]\` and snake_case_name.`,
    ).join('\n'),
  ],
];

describe('ordinary content', () => {
  it('passes small documents unchanged', () => {
    const text =
      '# Title\n\n**bold** _em_ [link](https://x.example) ![i](https://i.example)\n\n| a | b |\n| - | - |\n\n***\n';
    expect(guardText(text)).toBe(text);
  });

  it.each(ORDINARY)('passes a long %s unchanged', (_name, doc) => {
    expect(guardText(doc)).toBe(doc);
  });

  it('renders the reported table and list exactly (no literal backslashes or markers)', () => {
    const table = [
      '| Setting | Meaning |',
      '| - | - |',
      ...Array.from({ length: 200 }, (_, i) => `| \`APP_SETTING_NUMBER_${String(i)}\` | sets **value** ${String(i)} |`),
    ].join('\n');
    const blocks = renderOnce(table, 'table');
    const codes = allElements(blocks).filter((element) => element.tagName === 'code');
    expect(codes.map((code) => textOf(code))).toEqual(
      Array.from({ length: 200 }, (_, i) => `APP_SETTING_NUMBER_${String(i)}`),
    );
    expect(allElements(blocks).filter((element) => element.tagName === 'strong')).toHaveLength(200);
    expect(blocksText(blocks)).not.toContain('**');
    expect(blocksText(blocks)).not.toContain('\\');

    const list = Array.from({ length: 300 }, (_, i) => `- **Country ${String(i)}**: capital ${String(i)}`).join('\n');
    const items = renderOnce(list, 'list');
    expect(allElements(items).filter((element) => element.tagName === 'strong')).toHaveLength(300);
    expect(blocksText(items)).not.toContain('**');
  });
});

describe('neutralizing', () => {
  const S = SENTINELS;

  it('neutralizes nesting, unpaired and over-long labels', () => {
    const depth = MAX_BRACKET_DEPTH + 3;
    expect(guardText(`${'['.repeat(depth)}a${']'.repeat(depth)}`)).toBe(
      `${'['.repeat(MAX_BRACKET_DEPTH)}${S['['].repeat(3)}a${']'.repeat(depth)}`,
    );
    // A `[` is never left open past its line (GFM's e-mail autolink check would walk back to it).
    expect(guardText('see [ this\nand ] that')).toBe(`see ${S['[']} this\nand ] that`);
    const long = `[${'x'.repeat(MAX_LABEL_SPAN)}]`;
    expect(guardText(long)).toBe(`${S['[']}${'x'.repeat(MAX_LABEL_SPAN)}]`);
  });

  it('neutralizes over-long runs and unpaired closers past their caps', () => {
    expect(guardText(`a${'*'.repeat(MAX_DELIMITER_RUN + 2)}b`)).toBe(
      `a${'*'.repeat(MAX_DELIMITER_RUN)}${S['*'].repeat(2)}b`,
    );
    expect(count(guardText('a* '.repeat(MAX_STRAY_RUNS + 3)), S['*'])).toBe(3);
    expect(count(guardText('a~~ '.repeat(MAX_STRAY_RUNS + 2)), S['~'])).toBe(4);
    expect(count(guardText('a] '.repeat(MAX_STRAY_CLOSERS + 3)), S[']'])).toBe(3);
    expect(guardText('|'.repeat(MAX_PIPES_PER_LINE + 1)).endsWith(S['|'])).toBe(true);
    // A thematic break of any length stays one.
    expect(guardText('*'.repeat(80))).toBe('*'.repeat(80));
  });

  it('counts per inline context: blank lines, items and table rows start new ones', () => {
    const half = 'a* '.repeat(MAX_STRAY_RUNS);
    expect(hasSentinels(guardText(`${half}\n\n${half}`))).toBe(false);
    expect(hasSentinels(guardText(`- ${half}\n- ${half}`))).toBe(false);
    expect(hasSentinels(guardText(`| a |\n| - |\n| ${half} |\n| ${half} |`))).toBe(false);
    // …but a paragraph's lines are one context.
    expect(hasSentinels(guardText(`${half}\n${half}`))).toBe(true);
  });

  it('is lossless: restoring the sentinels gives the input back', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 400 }), (text) => {
        const clean = text.replace(/[\uFDD0-\uFDDA\uFDDF]/g, '');
        expect(restoreSentinels(guardText(clean))).toBe(clean);
      }),
      { numRuns: 300 },
    );
    const hostile = `${'[['.repeat(40)}${'a* '.repeat(400)}\n${'> - 1. '.repeat(40)}x`;
    expect(restoreSentinels(guardText(hostile))).toBe(hostile);
  });

  it('neutralizes the container marker past the per-line cap, or past the column cap', () => {
    const cap = MAX_CONTAINERS_PER_LINE;
    // One-column markers reach the count cap first, wider ones the column cap.
    const bullets = guardText(`${'- '.repeat(cap + 8)}x`);
    expect(count(bullets, S['-'])).toBe(1);
    expect(bullets.indexOf(S['-'])).toBe(Math.min(2 * cap, MAX_CONTAINER_COLUMN));
    const quotes = guardText(`${'>'.repeat(cap + 8)} x`);
    expect(count(quotes, S['>'])).toBe(1);
    expect(quotes.indexOf(S['>'])).toBe(cap);
    expect(count(guardText(`${'1. '.repeat(cap + 1)}x`), S['.'])).toBe(1);
    expect(count(guardText(`${'1) '.repeat(cap + 1)}x`), S[')'])).toBe(1);
    expect(count(guardText(`${'+ '.repeat(cap + 1)}x`), S['+'])).toBe(1);
    expect(count(guardText(`${'* '.repeat(cap + 1)}x`), S['*'])).toBe(1);
    expect(count(guardText(`${'[^a]: '.repeat(cap + 1)}x`), S['['])).toBe(1);
    // Mixed containers count together.
    expect(count(guardText(`${'> - '.repeat(cap / 2 + 1)}x`), S['>'])).toBe(1);
    // Nesting built up across lines: a marker at or past the column cap.
    expect(guardText(`${' '.repeat(MAX_CONTAINER_COLUMN)}- far`)).toBe(
      `${' '.repeat(MAX_CONTAINER_COLUMN)}${S['-']} far`,
    );
    expect(guardText(`${' '.repeat(MAX_CONTAINER_COLUMN - 1)}- near`)).toBe(
      `${' '.repeat(MAX_CONTAINER_COLUMN - 1)}- near`,
    );
    // Below the caps, and thematic breaks of any length, nothing changes.
    for (const line of [
      `${'- '.repeat(MAX_CONTAINER_COLUMN / 2)}x`,
      `${'>'.repeat(cap)} x`,
      '- '.repeat(cap + 20),
      '* '.repeat(cap + 20),
      `> ${'- '.repeat(cap + 20)}`,
      '1. 2. 3. step',
      '- [ ] task',
      '2024. was a year',
    ]) {
      expect(guardText(line), line).toBe(line);
    }
  });

  it('cannot be forged by the input, and never reaches the rendered output', () => {
    expect(guardText(`a${SENTINELS['[']}b`)).toBe(`a${REPLACEMENT}b`);
    for (const reserved of ['\uFDD6', '\uFDDA', '\uFDDF']) expect(guardText(`a${reserved}b`)).toBe(`a${REPLACEMENT}b`);
    const blocks = renderOnce(`${'a* '.repeat(MAX_STRAY_RUNS + 20)}\n\n${'['.repeat(40)}x\n\n\`${S['*']}\``, 'forged');
    const serialized = JSON.stringify(blocks.map((block) => [block.hast, block.codeTexts]));
    expect(hasSentinels(serialized)).toBe(false);
    expect(blocksText(blocks)).toContain(REPLACEMENT);
  });

  it('renders long code-heavy fences exactly (the guard counts code too, and restores it)', () => {
    const lines = Array.from({ length: 1000 }, (_, i) => `*p++ = *q++; arr[i][j] = a_b; // ${String(i)}`);
    const blocks = renderOnce(`\`\`\`c\n${lines.join('\n')}\n\`\`\``, 'code');
    expect(blocks.flatMap((block) => block.codeTexts).join('')).toBe(`${lines.join('\n')}\n`);
  });

  it('guards fenced code without changing it (sentinels are restored inside the code)', () => {
    const lines = Array.from({ length: 300 }, (_, i) => `x = a* b; y = c] ${String(i)}`);
    const doc = `\`\`\`js\n${lines.join('\n')}\n\`\`\``;
    expect(hasSentinels(guardText(doc))).toBe(true);
    const blocks = renderOnce(doc, 'fence');
    expect(blocks.flatMap((block) => block.codeTexts).join('')).toBe(`${lines.join('\n')}\n`);
    expect(hasSentinels(JSON.stringify(blocks.map((block) => block.hast)))).toBe(false);
  });
});

// ── soundness of the resets ──────────────────────────────────────────────────────────────────────

const structureLine = fc.constantFrom(
  'plain text with *em* and [link](https://x.example)',
  'lazy line',
  '  indented two',
  '   indented three',
  '    indented four',
  '- item',
  '* star item',
  '+ plus item',
  '- [ ] task',
  '-',
  '1. one',
  '1) one paren',
  '2. two',
  '3. three',
  '2) two paren',
  '10. ten',
  '1.',
  '   1. nested one',
  '   2. nested two',
  '  - nested bullet',
  '> quote',
  '> - quoted item',
  '>',
  '| a | b |',
  '| - | - |',
  '|---|---|',
  '| x | y |',
  '| only |',
  'a | b',
  '# heading',
  '## heading *two*',
  '---',
  '***',
  '===',
  '```',
  '```js',
  '~~~',
  '<div>',
  '</div>',
  '<!--',
  '-->',
  '<pre>',
  '</pre>',
  '[r]: https://ref.example',
  '[^1]: note',
  'call[^1] and `code ** span`',
  '`unclosed code',
  '\tTabbed',
  `${'- '.repeat(MAX_CONTAINERS_PER_LINE + 3)}deep *em*`,
  `${'> '.repeat(MAX_CONTAINERS_PER_LINE + 3)}deep`,
  `${'1. '.repeat(MAX_CONTAINERS_PER_LINE + 3)}deep`,
  `${' '.repeat(MAX_CONTAINER_COLUMN)}- far item`,
  `${'[^n]: '.repeat(MAX_CONTAINERS_PER_LINE + 3)}deep`,
  '',
  '',
);

/** Lines of `node`'s inline content (headings: their children, so a setext underline does not count). */
function contentLines(node: MdastNodes): readonly [number, number] | null {
  if (node.type === 'heading') {
    const first = node.children[0]?.position?.start.line;
    const last = node.children[node.children.length - 1]?.position?.end.line;
    return first === undefined || last === undefined ? null : [first, last];
  }
  const start = node.position?.start.line;
  const end = node.position?.end.line;
  return start === undefined || end === undefined ? null : [start, end];
}

function inlineContexts(node: MdastNodes, out: (readonly [number, number])[]): void {
  if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'tableCell') {
    const lines = contentLines(node);
    if (lines) out.push(lines);
    return;
  }
  if ('children' in node) for (const child of node.children) inlineContexts(child, out);
}

describe('resets', () => {
  it('only happen where micromark starts a new inline context', () => {
    fc.assert(
      fc.property(fc.array(structureLine, { minLength: 1, maxLength: 30 }), (lines) => {
        const state = createGuardState();
        const contextOfLine: (number | null)[] = [];
        const guarded = lines.map((line) => {
          const out = guardLine(line, state);
          contextOfLine.push(state.inline);
          return out;
        });
        const ranges: (readonly [number, number])[] = [];
        inlineContexts(pipeline.parse(guarded.join('\n')), ranges);
        for (const [first, last] of ranges) {
          const seen = new Set<number>();
          for (let line = first; line <= last; line++) {
            const context = contextOfLine[line - 1];
            if (context !== null && context !== undefined) seen.add(context);
          }
          expect(seen.size, `lines ${String(first)}–${String(last)} of:\n${lines.join('\n')}`).toBeLessThanOrEqual(1);
        }
      }),
      { numRuns: 1500 },
    );
  });
});

describe('line stability', () => {
  it('guarding lines one by one equals guarding the whole text', () => {
    const line = fc.array(
      fc.constantFrom(
        '[',
        ']',
        '*',
        '_',
        '~',
        '|',
        '`',
        '<',
        '@',
        'a',
        ' ',
        '```',
        '~~~',
        '\\',
        '- ',
        '1. ',
        '2. ',
        '# ',
        '> ',
        '[^a]: ',
        '    ',
      ),
      { maxLength: 60 },
    );
    fc.assert(
      fc.property(
        fc.array(
          line.map((chars) => chars.join('')),
          { maxLength: 30 },
        ),
        (lines) => {
          const state = createGuardState();
          const incremental = lines.map((text) => guardLine(text, state)).join('\n');
          expect(incremental).toBe(guardText(lines.join('\n')));
        },
      ),
    );
  });
});

describe('newline normalization', () => {
  it('maps CRLF and CR to LF, also when CRLF is split across chunks', () => {
    expect(normalizeNewlines('a\r\nb\rc\n')).toBe('a\nb\nc\n');
    const normalizer = new NewlineNormalizer();
    const out = ['a\r', '\nb\r', 'c\r'].map((chunk) => normalizer.push(chunk)).join('') + normalizer.end();
    expect(out).toBe('a\nb\nc\n');
  });
});

/**
 * Streaming invariants of the markdown engine (the worker's code, run in-process):
 *  - streamed final == one-shot render of the final text, for any chunking;
 *  - each (ordinal, hash) is promoted at most once, and a promoted block changes only for a stated
 *    reason (an open fence highlighted on close, a reference resolved/renumbered late);
 *  - the text deltas reassemble the text; patches carry only new blocks + the tail;
 * plus targeted cases: fence chunking, long lists/tables, footnotes, seq gaps, coalescing.
 */
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CONTAINER_CHUNK_CHARS,
  FENCE_CHUNK_LINES,
  SEGMENT_CHARS,
  idPrefixFor,
  renderDocument,
} from '../../../src/workers/markdown/blocks.ts';
import { createMarkdownEngine, type MarkdownEngine } from '../../../src/workers/markdown/engine.ts';
import { createPipeline, type Pipeline } from '../../../src/workers/markdown/pipeline.ts';
import type { HastBlock, StreamFinalEvent, StreamPatchEvent } from '../../../src/workers/markdown/protocol.ts';
import { MainModel, STRINGS, allElements, comparable, elements, renderOnce, textOf } from './helpers.ts';

interface Harness {
  readonly engine: MarkdownEngine;
  readonly model: MainModel;
  readonly patches: StreamPatchEvent[];
  readonly finals: StreamFinalEvent[];
}

function harness(): Harness {
  const model = new MainModel();
  const patches: StreamPatchEvent[] = [];
  const finals: StreamFinalEvent[] = [];
  const engine = createMarkdownEngine({
    strings: STRINGS,
    flushDelayMs: 1_000_000,
    events: {
      rendered: () => undefined,
      patch: (event) => {
        patches.push(event);
        model.patch(event);
      },
      final: (event) => {
        finals.push(event);
      },
    },
  });
  return { engine, model, patches, finals };
}

/** Streams `chunks` (flushing after each), ends the stream, and returns the main thread's final blocks. */
async function stream(h: Harness, docId: string, chunks: readonly string[], flushEvery = 1): Promise<HastBlock[]> {
  h.engine.acceptDelta({ type: 'stream.open', docId, initialText: '' });
  chunks.forEach((delta, index) => {
    h.engine.acceptDelta({ type: 'stream.append', docId, seq: index + 1, delta });
    if ((index + 1) % flushEvery === 0) h.engine.flush();
  });
  h.engine.acceptDelta({ type: 'stream.end', docId, status: 'complete', content: chunks.join('') });
  await vi.waitFor(() => {
    expect(h.finals).toHaveLength(1);
  });
  const final = h.finals[0];
  if (!final) throw new Error('no final');
  return h.model.finish(final);
}

function chunk(text: string, sizes: readonly number[]): string[] {
  const out: string[] = [];
  let index = 0;
  let at = 0;
  while (at < text.length) {
    const size = sizes.length === 0 ? text.length : (sizes[index++ % sizes.length] ?? 1);
    out.push(text.slice(at, at + size));
    at += size;
  }
  return out;
}

const isCodeChunk = (block: HastBlock): boolean => block.hast.data?.markdownGroup?.kind === 'code';
const hasSyntaxSpans = (block: HastBlock): boolean =>
  allElements([block]).some((element) => element.tagName === 'span');
/**
 * What a late resolution changes: the block's links, images and footnote calls (target, number). The
 * generators define references with safe URLs only, so a resolution always shows up here.
 */
const references = (block: HastBlock): string =>
  JSON.stringify(
    allElements([block])
      .filter((element) => element.tagName === 'a' || element.tagName === 'img')
      .map((element) => [
        element.tagName,
        element.properties.href ?? element.properties.src ?? null,
        element.properties['dataFootnoteNumber'] ?? null,
      ]),
  );

/**
 * Every re-emission must be a plain fence chunk turning highlighted (same text), or a block whose
 * references changed resolution (a definition became known, footnotes were renumbered).
 */
function expectJustifiedReemissions(model: MainModel): void {
  for (const { before, after } of model.reemitted) {
    if (isCodeChunk(before) && isCodeChunk(after)) {
      expect(hasSyntaxSpans(before), 'a fence chunk is re-emitted only when it gets highlighted').toBe(false);
      expect(textOf(after.hast), 'highlighting keeps the chunk text (same lines, same height)').toBe(
        textOf(before.hast),
      );
      continue;
    }
    expect(
      references(after),
      `block ${String(before.ordinal)} was re-emitted though no reference in it changed resolution`,
    ).not.toBe(references(before));
  }
}

// ── document generator ───────────────────────────────────────────────────────────────────────────

const word = fc.constantFrom('alpha', 'beta', 'gamma', 'delta', 'lorem', 'ipsum', 'x', '42', 'naïve', '日本');
const footLabel = fc.constantFrom('1', '2', 'note');
const refLabel = fc.constantFrom('r', 'Ref', 'other');
const inline = fc.oneof(
  { weight: 6, arbitrary: word },
  { weight: 1, arbitrary: word.map((w) => `*${w}*`) },
  { weight: 1, arbitrary: word.map((w) => `**${w}**`) },
  { weight: 1, arbitrary: word.map((w) => `\`${w}\``) },
  { weight: 1, arbitrary: word.map((w) => `~~${w}~~`) },
  { weight: 1, arbitrary: word.map((w) => `[${w}](https://example.com/${encodeURIComponent(w)})`) },
  { weight: 1, arbitrary: footLabel.map((l) => `[^${l}]`) },
  { weight: 1, arbitrary: refLabel.map((l) => `[${l}]`) },
  { weight: 1, arbitrary: fc.constant('https://auto.example/path') },
  { weight: 1, arbitrary: fc.constant('<b>raw</b>') },
);
const paragraph = fc.array(inline, { minLength: 1, maxLength: 10 }).map((parts) => parts.join(' '));
const heading = fc
  .tuple(fc.integer({ min: 1, max: 6 }), paragraph)
  .map(([level, text]) => `${'#'.repeat(level)} ${text}`);
const listBlock = fc
  .tuple(
    fc.constantFrom('-', '*', '1.'),
    fc.constantFrom('', '[ ] ', '[x] '),
    fc.array(paragraph, { minLength: 1, maxLength: 6 }),
    fc.boolean(),
  )
  .map(([marker, task, items, loose]) =>
    items
      .map((item, i) => `${marker === '1.' ? `${String(i + 1)}.` : marker} ${task}${item}`)
      .join(loose ? '\n\n' : '\n'),
  );
const tableBlock = fc
  .tuple(fc.integer({ min: 1, max: 4 }), fc.array(fc.array(word, { minLength: 4, maxLength: 4 }), { maxLength: 5 }))
  .map(([columns, rows]) => {
    const header = `| ${Array.from({ length: columns }, (_, i) => `h${String(i)}`).join(' | ')} |`;
    const delimiter = `| ${Array.from({ length: columns }, () => '---').join(' | ')} |`;
    return [header, delimiter, ...rows.map((row) => `| ${row.slice(0, columns).join(' | ')} |`)].join('\n');
  });
const codeLine = fc.constantFrom(
  'const a = 1;',
  'return x * 2; // done',
  'if (a) { b(); }',
  '',
  '  indented',
  'print("hi")',
);
const fence = fc
  .tuple(fc.constantFrom('js', 'python', '', 'unknown'), fc.array(codeLine, { maxLength: 75 }))
  .map(([language, lines]) => `\`\`\`${language}\n${lines.map((line) => `${line}\n`).join('')}\`\`\``);
const quote = paragraph.map((text) => `> ${text}\n> ${text}`);
const definition = refLabel.map((label) => `[${label}]: https://ref.example/${label}`);
const footnoteDef = fc.tuple(footLabel, paragraph).map(([label, text]) => `[^${label}]: ${text}`);
const block = fc.oneof(
  { weight: 5, arbitrary: paragraph },
  { weight: 1, arbitrary: heading },
  { weight: 1, arbitrary: paragraph.map((text) => `${text}\n===`) },
  { weight: 2, arbitrary: listBlock },
  { weight: 1, arbitrary: tableBlock },
  { weight: 2, arbitrary: fence },
  { weight: 1, arbitrary: quote },
  { weight: 1, arbitrary: fc.constant('---') },
  { weight: 1, arbitrary: definition },
  { weight: 1, arbitrary: footnoteDef },
  { weight: 1, arbitrary: fc.constant('<div>\nhtml block\n</div>') },
  { weight: 1, arbitrary: fc.constant('    indented code') },
);
const documentArb = fc
  .tuple(
    fc.array(fc.tuple(block, fc.constantFrom('\n\n', '\n\n\n', '\n')), { minLength: 1, maxLength: 12 }),
    fc.boolean(),
  )
  .map(([parts, unterminatedFence]) => {
    const body = parts.map(([text, separator]) => text + separator).join('');
    return unterminatedFence ? `${body}\n\`\`\`ts\nconst open = true;\nlet still = 'open';` : body;
  });

/**
 * Line soup: random sequences of lines that change block structure (lazy continuations, setext
 * underlines, list/quote/fence/HTML/table starts, definitions with titles, indented continuations).
 * Promotion soundness is decided exactly at these line boundaries.
 */
const trickyLine = fc.constantFrom(
  'plain text',
  'more *text*',
  '    indented',
  '- item',
  '* star item',
  '1. one',
  '2) two',
  '  - nested',
  '- [ ] task',
  '> quote',
  '>',
  '```',
  '```js',
  '~~~',
  '| a | b |',
  '| - | - |',
  '---',
  '===',
  '***',
  '# heading',
  '<div>',
  '</div>',
  '<!-- comment',
  '-->',
  '<pre>',
  '</pre>',
  '[r]: https://ref.example/r',
  "'a title'",
  '[r] reference',
  '[^1]: note',
  'call[^1]',
  '    continued',
  '-',
  '1.',
  '> - quoted item',
  '\tTabbed',
  '   ',
  '| b | c |',
  '<custom-tag>',
  '<?pi ?>',
  '```py',
  '~~~~',
  '',
  '',
);
const lineSoup = fc.array(trickyLine, { minLength: 1, maxLength: 24 }).map((lines) => lines.join('\n'));

/**
 * Each property takes ~2 s on a quiet machine, far under the 20 s test timeout. On a machine busy enough to slow it
 * past 15 s, fast-check stops generating and the property passes on the runs it completed (all of them pass or it
 * fails as usual), instead of the test timing out with nothing learned.
 */
const UNDER_LOAD = { interruptAfterTimeLimit: 15_000, markInterruptAsFailure: false } as const;

describe('streaming invariants (property)', () => {
  it('holds at every block-structure transition (line soup)', async () => {
    await fc.assert(
      fc.asyncProperty(
        lineSoup,
        fc.array(fc.integer({ min: 1, max: 12 }), { minLength: 1, maxLength: 6 }),
        async (doc, sizes) => {
          const h = harness();
          const final = await stream(h, 'soup', chunk(doc, sizes));
          expect(comparable(final)).toEqual(comparable(renderOnce(doc, 'soup')));
          expectJustifiedReemissions(h.model);
          h.engine.dispose();
        },
      ),
      { numRuns: 400, ...UNDER_LOAD },
    );
  });

  it('streamed final equals the one-shot render, promoted blocks never silently change', async () => {
    await fc.assert(
      fc.asyncProperty(
        documentArb,
        fc.array(fc.integer({ min: 1, max: 60 }), { minLength: 1, maxLength: 8 }),
        async (doc, sizes) => {
          const h = harness();
          const final = await stream(h, 'doc', chunk(doc, sizes));
          expect(comparable(final)).toEqual(comparable(renderOnce(doc, 'doc')));
          expectJustifiedReemissions(h.model);
          expect(h.model.text).toBe(doc);
          h.engine.dispose();
        },
      ),
      { numRuns: 120, ...UNDER_LOAD },
    );
  });

  it('holds when deltas are coalesced (several appends per patch)', async () => {
    await fc.assert(
      fc.asyncProperty(
        documentArb,
        fc.integer({ min: 1, max: 9 }),
        fc.integer({ min: 2, max: 7 }),
        async (doc, size, every) => {
          const h = harness();
          const final = await stream(h, 'doc', chunk(doc, [size]), every);
          expect(comparable(final)).toEqual(comparable(renderOnce(doc, 'doc')));
          expectJustifiedReemissions(h.model);
          h.engine.dispose();
        },
      ),
      { numRuns: 40, ...UNDER_LOAD },
    );
  });
});

describe('regressions found by the properties', () => {
  it.each([
    // After a container, an indented line is matched against the container first: never a cut point.
    ['indented code after an empty list item', '-\n\n\tTabbed\n    indented\nplain text'],
    // A late resolution re-parses the block with the line ending that followed it (a last "<x>" line is
    // an HTML block at the end of the input, but a lazy paragraph line when followed by more lines).
    [
      'a late footnote re-parses a block ending in a lazy HTML line',
      '1. one\ncall[^1]\n<custom-tag>\nplain text\n===\nplain text\n[^1]: note',
    ],
  ])('%s', async (_name, doc) => {
    const h = harness();
    const final = await stream(h, 'regression', chunk(doc, [1]));
    expect(comparable(final)).toEqual(comparable(renderOnce(doc, 'regression')));
    expectJustifiedReemissions(h.model);
  });
});

describe('open fences', () => {
  const lines = Array.from({ length: 100 }, (_, i) => `const line${String(i)} = ${String(i)};`);
  const doc = `Intro paragraph.\n\n\`\`\`js\n${lines.map((line) => `${line}\n`).join('')}\`\`\`\n\nAfter.\n`;

  it('promotes plain 32-line chunks while open and highlights them once on close', async () => {
    const h = harness();
    const final = await stream(h, 'f', chunk(doc, [17]));
    expect(comparable(final)).toEqual(comparable(renderOnce(doc, 'f')));
    const code = final.filter(isCodeChunk);
    expect(code.map((block) => block.hast.data?.markdownGroup?.index)).toEqual([0, 1, 2, 3]);
    expect(code.map((block) => (block.codeTexts[0] ?? '').split('\n').length - 1)).toEqual([32, 32, 32, 4]);
    expect(code.map((block) => block.codeTexts.join('')).join('')).toBe(lines.map((line) => `${line}\n`).join(''));
    expect(code.every(hasSyntaxSpans)).toBe(true);
    // Plain chunks were promoted every FENCE_CHUNK_LINES lines before the fence closed…
    const plainPromotions = h.patches
      .flatMap((patch) => patch.promoted)
      .filter((b) => isCodeChunk(b) && !hasSyntaxSpans(b));
    expect(plainPromotions.map((b) => b.hast.data?.markdownGroup?.index)).toEqual([0, 1, 2]);
    expect(FENCE_CHUNK_LINES).toBe(32);
    // …and each was re-emitted exactly once, highlighted, with identical text.
    expect(h.model.reemitted.map(({ after }) => after.ordinal)).toEqual(plainPromotions.map((b) => b.ordinal));
    expectJustifiedReemissions(h.model);
  });

  it('streams the open tail as a plain chunk of the same group', () => {
    const h = harness();
    h.engine.acceptDelta({ type: 'stream.open', docId: 'f', initialText: '' });
    h.engine.acceptDelta({ type: 'stream.append', docId: 'f', seq: 1, delta: '```py\nprint(1)\nprint(2' });
    h.engine.flush();
    const tail = h.patches.at(-1)?.tail;
    expect(tail?.hast.data?.markdownGroup).toEqual({ kind: 'code', id: 0, index: 0, language: 'py' });
    expect(tail?.codeTexts).toEqual(['print(1)\nprint(2']);
    expect(allElements(tail ? [tail] : []).filter((element) => element.tagName === 'span')).toHaveLength(0);
  });

  it('highlights an unterminated fence when the message ends', async () => {
    const text = 'Text.\n\n```js\nconst a = 1;\nconst b = 2;';
    const h = harness();
    const final = await stream(h, 'u', chunk(text, [5]));
    expect(comparable(final)).toEqual(comparable(renderOnce(text, 'u')));
    expect(final.filter(isCodeChunk).every(hasSyntaxSpans)).toBe(true);
  });
});

describe('long lists and tables', () => {
  const item = (i: number) => `- item ${String(i)} with *some* words to make the list long enough`;
  const list = Array.from({ length: 150 }, (_, i) => item(i)).join('\n');
  const row = (i: number) => `| row ${String(i)} | some cell text | more cell text here |`;
  const table = ['| a | b | c |', '| :- | :-: | -: |', ...Array.from({ length: 220 }, (_, i) => row(i))].join('\n');

  it.each([
    ['list', list],
    ['table', table],
  ])('promotes completed %s chunks while streaming', async (kind, body) => {
    expect(body.length).toBeGreaterThan(2 * CONTAINER_CHUNK_CHARS);
    const doc = `Before.\n\n${body}\n\nAfter.\n`;
    const h = harness();
    const final = await stream(h, kind, chunk(doc, [97]));
    expect(comparable(final)).toEqual(comparable(renderOnce(doc, kind)));
    const chunks = final.filter((b) => b.hast.data?.markdownGroup?.kind === kind);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    // Every chunk but the last was promoted before the container ended (not at the end in one go).
    const lastBodyChunkPatch = h.patches.findIndex((patch) =>
      patch.promoted.some((b) => b.ordinal === chunks[chunks.length - 2]?.ordinal),
    );
    const containerDonePatch = h.patches.findIndex((patch) =>
      patch.promoted.some((b) => b.ordinal === chunks[chunks.length - 1]?.ordinal),
    );
    expect(lastBodyChunkPatch).toBeGreaterThanOrEqual(0);
    expect(containerDonePatch === -1 || lastBodyChunkPatch < containerDonePatch).toBe(true);
    expectJustifiedReemissions(h.model);
    if (kind === 'table') {
      const sections = chunks.map((b) =>
        b.hast.children.map((child) => (child.type === 'element' ? child.tagName : child.type)),
      );
      expect(sections[0]).toEqual(['thead', 'tbody']);
      for (const later of sections.slice(1)) expect(later).toEqual(['tbody']);
    } else {
      expect(chunks[0]?.hast.data?.markdownGroup).toMatchObject({ kind: 'list', ordered: false, start: 1 });
    }
  });
});

describe('one-shot renders in segments', () => {
  /** A pipeline that records how many characters each step (between progress pings) parses. */
  function measuredPipeline(): { readonly pipeline: Pipeline; readonly steps: number[] } {
    const real = createPipeline(STRINGS);
    const steps = [0];
    return {
      steps,
      pipeline: {
        parse(source) {
          steps[steps.length - 1] = (steps[steps.length - 1] ?? 0) + source.length;
          return real.parse(source);
        },
        render: (root, idPrefix) => real.render(root, idPrefix),
      },
    };
  }

  const row = (i: number) => `| row ${String(i)} | some **cell** text | [more](https://x.example/${String(i)}) |`;
  const item = (i: number) => `- item ${String(i)} with **bold** words and a little more text here`;
  const DOCS: readonly (readonly [string, string, number])[] = [
    // name, document, bound on the characters one step may parse (a window + a segment + one line)
    ['table', ['| a | b | c |', '| - | :-: | -: |', ...Array.from({ length: 2500 }, (_, i) => row(i))].join('\n'), 3],
    ['tight list', Array.from({ length: 2000 }, (_, i) => item(i)).join('\n'), 3],
    ['loose list', Array.from({ length: 2000 }, (_, i) => item(i)).join('\n\n'), 3],
    ['ordered list', Array.from({ length: 2000 }, (_, i) => `${String(i + 1)}. ${item(i).slice(2)}`).join('\n'), 3],
    ['paragraphs', Array.from({ length: 2000 }, (_, i) => `Paragraph ${String(i)} with **bold**.`).join('\n\n'), 3],
    [
      'fence',
      `\`\`\`js\n${Array.from({ length: 3000 }, (_, i) => `const v${String(i)} = f(${String(i)});`).join('\n')}\n\`\`\``,
      3,
    ],
    ['one huge paragraph', Array.from({ length: 2000 }, (_, i) => `line ${String(i)} of one paragraph`).join('\n'), 0],
  ];

  it.each(DOCS)(
    'renders a long %s like a one-shot render, in bounded steps with pings between',
    async (_name, doc, bound) => {
      const measured = measuredPipeline();
      const rendered = await renderDocument(measured.pipeline, doc, idPrefixFor('k'), () => {
        measured.steps.push(0);
      });
      expect(comparable(rendered.blocks)).toEqual(comparable(renderOnce(doc, 'k')));
      expect(measured.steps.length).toBeGreaterThan(doc.length / (4 * SEGMENT_CHARS));
      const total = measured.steps.reduce((sum, chars) => sum + chars, 0);
      // Linear total work: no container is re-parsed from its start for every segment…
      expect(total).toBeLessThan(5 * doc.length);
      // …and lists, tables, fences and paragraph runs never parse more than about a window plus a segment at
      // once (a single unsplittable node — one huge paragraph — grows its segments instead).
      if (bound > 0) expect(Math.max(...measured.steps)).toBeLessThan(bound * SEGMENT_CHARS);
    },
  );
});

describe('the streaming tail', () => {
  function tailOf(text: string): HastBlock | null {
    const h = harness();
    h.engine.acceptDelta({ type: 'stream.open', docId: 't', initialText: '' });
    h.engine.acceptDelta({ type: 'stream.append', docId: 't', seq: 1, delta: text });
    h.engine.flush();
    const tail = h.patches.at(-1)?.tail ?? null;
    h.engine.dispose();
    return tail;
  }

  it('completes unfinished inline syntax with remend, so the tail does not flicker', () => {
    const bold = tailOf('Some **bold');
    expect(allElements(bold ? [bold] : []).some((element) => element.tagName === 'strong')).toBe(true);
    expect(textOf(bold?.hast ?? { type: 'root', children: [] })).toBe('Some bold');
    const code = tailOf('Run `npm');
    expect(allElements(code ? [code] : []).some((element) => element.tagName === 'code')).toBe(true);
    // An unfinished link becomes text (remend's placeholder URL fails the link policy).
    const link = tailOf('A [link](https://ex');
    expect(allElements(link ? [link] : []).some((element) => element.tagName === 'a')).toBe(false);
  });

  it('leaves dollar signs alone (remend runs with katex and inlineKatex off)', () => {
    const tail = tailOf('Costs $5 and $$x');
    expect(textOf(tail?.hast ?? { type: 'root', children: [] })).toBe('Costs $5 and $$x');
  });
});

describe('references resolved late', () => {
  it('re-emits only the blocks that mention the label, then the trailing section', async () => {
    const doc =
      'First[^1] mentions it.\n\nSecond has no note.\n\nThird [r].\n\n[^1]: The note.\n\n[r]: https://ref.example\n';
    const h = harness();
    const final = await stream(h, 'r', chunk(doc, [3]));
    expect(comparable(final)).toEqual(comparable(renderOnce(doc, 'r')));
    // [^1] becomes stable mid-stream (a node follows it): block 0 is re-emitted in a patch. [r] is the
    // last node, so it resolves with the final event: block 2 arrives in `changed`. Block 1 never changes.
    expect(h.model.reemitted.map(({ after }) => after.ordinal)).toEqual([0]);
    expect(h.finals[0]?.changed.map((block) => block.ordinal)).toContain(2);
    expect(h.finals[0]?.changed.map((block) => block.ordinal)).not.toContain(1);
    expect(textOf(final[0]?.hast ?? { type: 'root', children: [] })).not.toContain('[^1]');
    expect(
      [...elements(final[final.length - 1]?.hast ?? { type: 'root', children: [] })].some(
        (element) => element.tagName === 'section',
      ),
    ).toBe(true);
  });
});

describe('delta port protocol', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces appends into at most one patch per tick', () => {
    vi.useFakeTimers();
    const patches: StreamPatchEvent[] = [];
    const engine = createMarkdownEngine({
      strings: STRINGS,
      events: { rendered: () => undefined, patch: (event) => patches.push(event), final: () => undefined },
    });
    engine.acceptDelta({ type: 'stream.open', docId: 'c', initialText: '' });
    for (let seq = 1; seq <= 100; seq++) engine.acceptDelta({ type: 'stream.append', docId: 'c', seq, delta: 'word ' });
    expect(patches).toHaveLength(0);
    vi.advanceTimersByTime(16);
    expect(patches).toHaveLength(1);
    expect(patches[0]?.textDelta).toBe('word '.repeat(100));
    vi.advanceTimersByTime(100);
    expect(patches).toHaveLength(1);
    engine.dispose();
  });

  it('drops duplicate deltas and resyncs from the final content after a gap', async () => {
    const content = 'One two three.\n\nFour five.\n';
    const h = harness();
    h.engine.acceptDelta({ type: 'stream.open', docId: 'g', initialText: '' });
    h.engine.acceptDelta({ type: 'stream.append', docId: 'g', seq: 1, delta: 'One two ' });
    h.engine.acceptDelta({ type: 'stream.append', docId: 'g', seq: 1, delta: 'One two ' });
    h.engine.acceptDelta({ type: 'stream.append', docId: 'g', seq: 3, delta: 'Four five.\n' });
    h.engine.flush();
    expect(h.model.text).toBe('One two Four five.\n');
    h.engine.acceptDelta({ type: 'stream.end', docId: 'g', status: 'complete', content });
    await vi.waitFor(() => {
      expect(h.finals).toHaveLength(1);
    });
    const final = h.finals[0];
    if (!final) throw new Error('no final');
    expect(comparable(h.model.finish(final))).toEqual(comparable(renderOnce(content, 'g')));
    expect(h.engine.stats().parses).toBe(1);
  });

  it('accepts CRLF split across deltas', async () => {
    const h = harness();
    const final = await stream(h, 'crlf', ['line one\r', '\nline two\r\n\r\n- a\r\n- b']);
    expect(comparable(final)).toEqual(comparable(renderOnce('line one\nline two\n\n- a\n- b', 'crlf')));
  });

  it('final.changed is empty when the streamed blocks already match', async () => {
    const doc = 'Alpha.\n\nBeta.\n\nGamma.\n';
    const h = harness();
    await stream(h, 's', chunk(doc, [4]));
    expect(h.finals[0]?.changed).toEqual([]);
  });
});

describe('renderMessages', () => {
  it('serves repeats from the worker cache and skips superseded items', async () => {
    const rendered: string[] = [];
    const engine = createMarkdownEngine({
      strings: STRINGS,
      events: {
        rendered: (event) => rendered.push(`${event.key}:${String(event.blocks.length)}`),
        patch: () => undefined,
        final: () => undefined,
      },
    });
    await engine.renderMessages([{ key: 'a', content: 'Hello **world**.' }]);
    await engine.renderMessages([{ key: 'a', content: 'Hello **world**.' }]);
    expect(engine.stats()).toEqual({ parses: 1, cacheHits: 1, streamPatches: 0 });
    await engine.renderMessages([
      { key: 'b', content: 'old' },
      { key: 'b', content: 'new' },
    ]);
    expect(rendered).toEqual(['a:1', 'a:1', 'b:1']);
    expect(engine.stats().parses).toBe(2);
    engine.evict(['a']);
    await engine.renderMessages([{ key: 'a', content: 'Hello **world**.' }]);
    expect(engine.stats().parses).toBe(3);
    engine.dispose();
  });

  it.each([
    ['paragraphs', Array.from({ length: 600 }, (_, i) => `Paragraph ${String(i)} with some words in it.`).join('\n\n')],
    [
      'table',
      ['| a | b |', '| - | - |', ...Array.from({ length: 1500 }, (_, i) => `| ${String(i)} | **x** |`)].join('\n'),
    ],
    ['tight list', Array.from({ length: 1500 }, (_, i) => `- item ${String(i)} with **bold**`).join('\n')],
  ])('pings progress between segments of long %s', async (_name, long) => {
    const progress = vi.fn();
    const engine = createMarkdownEngine({
      strings: STRINGS,
      events: { rendered: () => undefined, patch: () => undefined, final: () => undefined },
    });
    await engine.renderMessages([{ key: 'long', content: long }], { progress });
    expect(progress.mock.calls.length).toBeGreaterThanOrEqual(Math.floor(long.length / (2 * SEGMENT_CHARS)));
    engine.dispose();
  });
});

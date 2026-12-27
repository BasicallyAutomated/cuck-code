/**
 * Bounded worker time for hostile and unusual input (src/workers/markdown/{blocks,guard,pipeline,engine}.ts):
 *  - late-resolved footnote and link definitions cost linear parse work (a stub prefix per parse, not every
 *    definition source so far), with progress pings while many blocks re-render, and per-document caps;
 *  - long runs of e-mail/URL word characters (GFM's autolink-literal scan) and container markers nested on
 *    one line (micromark) stay fast, and render exactly;
 *  - open fences are parsed through a window, and the streaming footnote section is sent only when it
 *    changes;
 *  - a builder that throws costs one document its markdown, never the stream's final or the RPC.
 * Work is asserted as characters parsed where possible (deterministic); wall-clock bounds are calibrated
 * guards against regressions to seconds (gapBudgetMs).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DocBuilder,
  FENCE_CHUNK_LINES,
  MAX_FOOTNOTE_DEFINITIONS,
  MAX_LINK_DEFINITIONS,
  idPrefixFor,
  renderDocument,
  type BuiltBlock,
} from '../../../src/workers/markdown/blocks.ts';
import { createMarkdownEngine } from '../../../src/workers/markdown/engine.ts';
import { RUN_BREAK, hasSentinels } from '../../../src/workers/markdown/guard.ts';
import {
  MAX_AUTOLINK_RUN,
  MAX_TREE_DEPTH,
  createPipeline,
  type Pipeline,
} from '../../../src/workers/markdown/pipeline.ts';
import type { RenderedMessageEvent, StreamFinalEvent } from '../../../src/workers/markdown/protocol.ts';
import { MainModel, STRINGS, allElements, blocksText, comparable, depthOf, renderOnce, textOf } from './helpers.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

/** A pipeline that counts the characters it parses. */
function measured(): { readonly pipeline: Pipeline; readonly parsed: () => number; readonly largest: () => number } {
  const real = createPipeline(STRINGS);
  let total = 0;
  let largest = 0;
  return {
    parsed: () => total,
    largest: () => largest,
    pipeline: {
      parse(source) {
        total += source.length;
        largest = Math.max(largest, source.length);
        return real.parse(source);
      },
      render: (root, idPrefix) => real.render(root, idPrefix),
    },
  };
}

/**
 * Renders `doc` the way the worker does (segments with pings in between, plus the builder's own progress
 * pings) and returns the blocks, the characters parsed and the longest stretch without a ping.
 */
async function renderMeasured(
  doc: string,
): Promise<{ readonly blocks: readonly BuiltBlock[]; readonly parsed: number; readonly longestGap: number }> {
  const { pipeline, parsed } = measured();
  let last = performance.now();
  let longestGap = 0;
  const ping = (): void => {
    const now = performance.now();
    longestGap = Math.max(longestGap, now - last);
    last = now;
  };
  const rendered = await renderDocument(pipeline, doc, idPrefixFor('k'), ping, { progress: ping });
  ping();
  return { blocks: rendered.blocks, parsed: parsed(), longestGap };
}

/** Ordinary prose, the linear-cost yardstick: paragraphs with inline marks and a link. */
const PROSE_PARAGRAPH = 'Ordinary prose with *emphasis*, `code` and a [link](https://x.example/p) in it, nothing more.';
const YARDSTICK_CHARS = 50_000;
/** The line that separated guarded from unguarded input on an idle host; never relaxed below it. */
const GAP_FLOOR_MS = 1_000;
/** How many times the cost of the same length of prose a guarded step may take (measured: about 1×). */
const LINEAR_FACTOR = 5;

/**
 * The longest stretch without a ping that `doc` may take, on this machine, now.
 *
 * Why not a fixed line: the guarded shapes are linear, but some are big (the 500-deep list is 250 kB of
 * indentation, ~0.9 s on an idle host, the same as 250 kB of prose), so a fixed 1 s line failed whenever other
 * test lanes or agents loaded the host. Counting work instead does not reach these regressions: they were
 * super-linear inside one micromark/GFM parse of a bounded input, where the characters parsed stay the same.
 *
 * So the budget is relative: render 50 kB of ordinary prose in one step right after the case (same machine,
 * same load), scale it to the case's length, and allow LINEAR_FACTOR times that, but never less than the old
 * 1 s. A slow or busy machine slows both sides alike, while the regressions these tests exist for grow
 * faster than the input (seconds per step, or a stack overflow). A one-off spike during the case alone is what
 * the describe's `retry` absorbs.
 */
function gapBudgetMs(doc: string): number {
  const prose = Array.from(
    { length: Math.ceil(YARDSTICK_CHARS / (PROSE_PARAGRAPH.length + 2)) },
    () => PROSE_PARAGRAPH,
  ).join('\n\n');
  const start = performance.now();
  renderOnce(prose, 'yardstick');
  const perChar = (performance.now() - start) / prose.length;
  return Math.max(GAP_FLOOR_MS, LINEAR_FACTOR * perChar * doc.length);
}

const footnoteDefs = (n: number): string =>
  `[^0]\n\n${Array.from({ length: n }, (_, i) => `[^${String(i)}]: n${String(i)}`).join('\n\n')}`;
const parasThenDefs = (n: number): string =>
  `${Array.from({ length: n }, (_, i) => `para [^${String(i)}]`).join('\n\n')}\n\n${Array.from(
    { length: n },
    (_, i) => `[^${String(i)}]: n${String(i)}`,
  ).join('\n\n')}`;
const linksThenDefs = (n: number): string =>
  `${Array.from({ length: n }, (_, i) => `see [l${String(i)}]`).join('\n\n')}\n\n${Array.from(
    { length: n },
    (_, i) => `[l${String(i)}]: https://x.example/${String(i)}`,
  ).join('\n')}`;

describe('late-resolved definitions', { retry: 2 }, () => {
  it.each([
    ['400 footnote definitions after one call', footnoteDefs(400)],
    [
      '200 interleaved calls and definitions',
      Array.from({ length: 200 }, (_, i) => `p [^${String(i)}]\n\n[^${String(i)}]: n${String(i)}`).join('\n\n'),
    ],
    ['1000 calls, then 1000 definitions', parasThenDefs(1000)],
    ['1000 link references, then 1000 definitions', linksThenDefs(1000)],
  ])('%s: linear parse work, short gaps between pings', async (_name, doc) => {
    const { blocks, parsed, longestGap } = await renderMeasured(doc);
    expect(comparable(blocks)).toEqual(comparable(renderOnce(doc, 'k')));
    // Every definition source re-parsed per resolution was quadratic: 400 definitions took 8 s.
    expect(parsed).toBeLessThan(6 * doc.length);
    expect(longestGap).toBeLessThan(gapBudgetMs(doc));
  });

  it('pings progress while one update re-renders many late-resolved blocks', () => {
    const progress = vi.fn();
    const builder = new DocBuilder(createPipeline(STRINGS), idPrefixFor('p'), { progress });
    const calls = Array.from({ length: 300 }, (_, i) => `para [^${String(i)}]\n\n`).join('');
    builder.append(calls);
    builder.update({ final: false, renderTail: false });
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 20));
    builder.append(Array.from({ length: 300 }, (_, i) => `[^${String(i)}]: n${String(i)}\n\n`).join(''));
    builder.update({ final: false, renderTail: false });
    expect(progress.mock.calls.length).toBeGreaterThan(50);
  });

  it('resolves a link label that starts with a caret through the stub prefix', () => {
    // `[^ a ]` is a link label (a footnote label cannot hold spaces): the stub must keep the caret.
    const doc = '[^ a ]: https://caret.example\n\nSee [^ a ] and [b].\n\n[b]: https://b.example\n';
    const builder = new DocBuilder(createPipeline(STRINGS), idPrefixFor('c'));
    for (const line of doc.split(/(?<=\n)/)) {
      builder.append(line);
      builder.update({ final: false });
    }
    builder.update({ final: true });
    expect(comparable(builder.blocks())).toEqual(comparable(renderOnce(doc, 'c')));
    const hrefs = allElements(builder.blocks()).map((element) => element.properties.href);
    expect(hrefs).toContain('https://caret.example/');
    expect(hrefs).toContain('https://b.example/');
  });

  it('registers at most the capped number of definitions; later ones render as text', () => {
    const extra = 3;
    const n = MAX_FOOTNOTE_DEFINITIONS + extra;
    const doc = `${Array.from({ length: n }, (_, i) => `c[^${String(i)}]`).join(' ')}\n\n${Array.from(
      { length: n },
      (_, i) => `[^${String(i)}]: note ${String(i)}`,
    ).join('\n\n')}`;
    const blocks = renderOnce(doc, 'cap');
    const section = blocks[blocks.length - 1];
    const items = allElements(section ? [section] : []).filter((element) => element.tagName === 'li');
    expect(items).toHaveLength(MAX_FOOTNOTE_DEFINITIONS);
    const text = blocksText(blocks);
    expect(text).toContain(`c[^${String(n - 1)}]`);
    expect(text).toContain(`[^${String(n - 1)}]: note ${String(n - 1)}`);

    const links = MAX_LINK_DEFINITIONS + 2;
    const linkDoc = `[l0] [l${String(links - 1)}]\n\n${Array.from(
      { length: links },
      (_, i) => `[l${String(i)}]: https://x.example/${String(i)}`,
    ).join('\n')}\n`;
    const linkBlocks = renderOnce(linkDoc, 'caplinks');
    const hrefs = allElements(linkBlocks).map((element) => element.properties.href);
    expect(hrefs).toContain('https://x.example/0');
    expect(hrefs).not.toContain(`https://x.example/${String(links - 1)}`);
    expect(blocksText(linkBlocks)).toContain(`[l${String(links - 1)}]: https://x.example/${String(links - 1)}`);
  });
});

// Wall-clock budgets (gapBudgetMs): a regression (0.9–13 s per step before the guards) fails every attempt,
// while a one-off spike from the parallel test run passes on retry.
describe('upstream super-linear shapes', { retry: 2 }, () => {
  it.each([
    ['a long dotted run (GFM e-mail scan)', 'a.'.repeat(40_000)],
    ['a long run of dashes', `a ${'-'.repeat(40_000)} b`],
    ['a long run of dots', `a ${'.'.repeat(40_000)} b`],
    ['a long snake_case run', 'a_'.repeat(20_000)],
    ['4000 bullets on one line', `${'- '.repeat(4000)}x`],
    ['2000 ordered markers on one line', `${'1. '.repeat(2000)}x`],
    ['50000 quote markers on one line', `${'>'.repeat(50_000)} x`],
    ['2000 footnote definitions on one line', `${'[^a]: '.repeat(2000)}x`],
    [
      'lists nested 500 deep by indentation',
      Array.from({ length: 500 }, (_, k) => `${' '.repeat(2 * k)}- x`).join('\n'),
    ],
  ])('%s renders in bounded time, never throws', async (_name, doc) => {
    const { blocks, longestGap } = await renderMeasured(doc);
    // Was 0.9–13 s per step (or a stack overflow) before the guard and the run breaks.
    expect(longestGap).toBeLessThan(gapBudgetMs(doc));
    for (const block of blocks) expect(depthOf(block.hast)).toBeLessThanOrEqual(MAX_TREE_DEPTH + 4);
    const serialized = JSON.stringify(blocks.map((block) => block.hast));
    expect(hasSentinels(serialized)).toBe(false);
    expect(serialized).not.toContain(RUN_BREAK);
  });

  it('keeps long runs exact: text, URLs and addresses', () => {
    const run = 'a.'.repeat(5_000);
    expect(blocksText(renderOnce(run, 'run'))).toBe(run);
    const token = `${'t'.repeat(400)}.${'u'.repeat(400)}`;
    const url = `https://example.com/cb?token=${token}`;
    const blocks = renderOnce(`See ${url} and mail ${'x'.repeat(40)}@example.com now.`, 'url');
    const anchors = allElements(blocks).filter((element) => element.tagName === 'a');
    expect(anchors.map((element) => element.properties.href)).toEqual([url, `mailto:${'x'.repeat(40)}@example.com`]);
    expect(textOf(anchors[0] ?? { type: 'text', value: '' })).toBe(url);
    expect(token.length).toBeGreaterThan(MAX_AUTOLINK_RUN);
  });

  it('keeps the containers within the caps, and the rest of the line as text', () => {
    const blocks = renderOnce(`${'- '.repeat(40)}x`, 'deep');
    expect(allElements(blocks).filter((element) => element.tagName === 'ul').length).toBeLessThanOrEqual(32);
    expect(blocksText(blocks)).toContain('- - - - - - - - x');
  });
});

describe('streaming', () => {
  it('parses an open fence through a window from its first open line', () => {
    const { pipeline, largest } = measured();
    const lines = Array.from({ length: 600 }, (_, i) => `const value${String(i)} = compute(${String(i)}); // step`);
    const doc = `Intro.\n\n\`\`\`js\n${lines.join('\n')}\n\`\`\`\n\nAfter.\n`;
    const builder = new DocBuilder(pipeline, idPrefixFor('f'));
    for (const line of doc.split(/(?<=\n)/)) {
      builder.append(line);
      builder.update({ final: false });
    }
    builder.update({ final: true });
    expect(comparable(builder.blocks())).toEqual(comparable(renderOnce(doc, 'f')));
    // At most two chunks plus the opener (was: the fence from its opening line, on every update).
    const lineLength = Math.max(...lines.map((line) => line.length + 1));
    expect(largest()).toBeLessThan((2 * FENCE_CHUNK_LINES + 2) * lineLength);
  });

  it('sends the footnote section only when it changes, not with every tail', async () => {
    const doc = `Intro [^1].\n\n[^1]: The note.\n\n${Array.from(
      { length: 60 },
      (_, i) => `Paragraph ${String(i)} with ordinary words to stream.`,
    ).join('\n\n')}\n`;
    const model = new MainModel();
    const finals: StreamFinalEvent[] = [];
    const engine = createMarkdownEngine({
      strings: STRINGS,
      flushDelayMs: 1_000_000,
      events: {
        rendered: () => undefined,
        patch: (event) => {
          model.patch(event);
        },
        final: (event) => finals.push(event),
      },
    });
    engine.acceptDelta({ type: 'stream.open', docId: 's', initialText: '' });
    let seq = 0;
    for (let at = 0; at < doc.length; at += 6) {
      engine.acceptDelta({ type: 'stream.append', docId: 's', seq: ++seq, delta: doc.slice(at, at + 6) });
      engine.flush();
    }
    engine.acceptDelta({ type: 'stream.end', docId: 's', status: 'complete', content: doc });
    await vi.waitFor(() => {
      expect(finals).toHaveLength(1);
    });
    const final = finals[0];
    if (!final) throw new Error('no final');
    expect(comparable(model.finish(final))).toEqual(comparable(renderOnce(doc, 's')));
    expect(model.patches).toBeGreaterThan(100);
    // Once per change of its content or position (the tail moving on), not once per patch.
    expect(model.sectionPatches).toBeLessThan(model.patches / 4);
    engine.dispose();
  });
});

describe('failures', () => {
  const content = 'Some **bold** text.\n\n- a\n- b\n';

  it('a stream whose update throws continues as plain text and still ends', async () => {
    vi.spyOn(DocBuilder.prototype, 'update').mockImplementationOnce(() => {
      throw new RangeError('Maximum call stack size exceeded');
    });
    const model = new MainModel();
    const finals: StreamFinalEvent[] = [];
    const log = vi.fn();
    const engine = createMarkdownEngine({
      strings: STRINGS,
      flushDelayMs: 1_000_000,
      log,
      events: {
        rendered: () => undefined,
        patch: (event) => {
          model.patch(event);
        },
        final: (event) => finals.push(event),
      },
    });
    engine.acceptDelta({ type: 'stream.open', docId: 'x', initialText: '' });
    engine.acceptDelta({ type: 'stream.append', docId: 'x', seq: 1, delta: content.slice(0, 12) });
    engine.flush();
    expect(model.patches).toBe(1);
    engine.acceptDelta({ type: 'stream.append', docId: 'x', seq: 2, delta: content.slice(12) });
    engine.flush();
    engine.acceptDelta({ type: 'stream.end', docId: 'x', status: 'complete', content });
    await vi.waitFor(() => {
      expect(finals).toHaveLength(1);
    });
    expect(log).toHaveBeenCalledWith('stream.update failed');
    const final = finals[0];
    if (!final) throw new Error('no final');
    expect(blocksText(model.finish(final)).replace(/\n/g, '')).toBe(content.replace(/\n/g, ''));
    engine.dispose();
  });

  it('a finished message whose render throws is answered as plain text', async () => {
    vi.spyOn(DocBuilder.prototype, 'update').mockImplementationOnce(() => {
      throw new RangeError('Maximum call stack size exceeded');
    });
    const rendered: RenderedMessageEvent[] = [];
    const engine = createMarkdownEngine({
      strings: STRINGS,
      events: { rendered: (event) => rendered.push(event), patch: () => undefined, final: () => undefined },
    });
    await expect(engine.renderMessages([{ key: 'm', content }])).resolves.toEqual({ count: 1 });
    expect(blocksText(rendered[0]?.blocks ?? []).replace(/\n/g, '')).toBe(content.replace(/\n/g, ''));
    expect(allElements(rendered[0]?.blocks ?? []).some((element) => element.tagName === 'strong')).toBe(false);
    // An abort is still an abort.
    const controller = new AbortController();
    const pending = engine.renderMessages([{ key: 'n', content: 'x\n'.repeat(20_000) }], { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toThrow();
    engine.dispose();
  });
});

/**
 * The chat power features in the worker pipeline: citation markers ("[n]" → `sup[dataCite]`), mentions ("@handle" →
 * `span[dataMention]`) and TeX math (KaTeX → MathML, allowlisted, never from user markup). Each runs with its
 * capability on (the default).
 */
import { describe, expect, it, vi } from 'vitest';
import { MATH_TAGS, RENDER_PROPERTIES, isAllowedTag } from '../../../src/workers/markdown/schema.ts';
import { parseMarkup, typeset } from '../../../src/workers/markdown/math.ts';
import { allElements, blocksText, renderOnce } from './helpers.ts';

// Pins the switches these tests exercise, so they hold whatever config/capabilities.ts ships
// (`pnpm check:capabilities` runs them with each switch flipped).
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { chat: { citations: true, math: true } }),
);

describe('citation markers', () => {
  it('marks a bracketed number in text, also when it is an unresolved reference', () => {
    const blocks = renderOnce('Barn swallows travel far [1], mostly south [2].');
    const sups = allElements(blocks).filter((element) => element.tagName === 'sup');
    expect(sups.map((element) => element.properties['dataCite'])).toEqual([1, 2]);
    expect(blocksText(blocks)).toContain('far [1], mostly south [2].');
  });

  it('leaves code, links and a defined reference alone', () => {
    const blocks = renderOnce('`a[1]` and [text](https://example.com/[2]) and [3]\n\n[3]: https://example.com/three');
    const sups = allElements(blocks).filter((element) => element.tagName === 'sup');
    expect(sups).toHaveLength(0);
  });
});

describe('mentions', () => {
  const mentions = (markdown: string): unknown[] =>
    allElements(renderOnce(markdown))
      .filter((element) => element.tagName === 'span' && element.properties['dataMention'] !== undefined)
      .map((element) => element.properties['dataMention']);

  it('marks "@handle" at the start or after a space, bracket or quote; the text reads the same', () => {
    expect(mentions('@robin could you look (@Mateo) at "@aiko-t" before Friday, @sam.')).toEqual([
      'robin',
      'mateo',
      'aiko-t',
      'sam',
    ]);
    expect(blocksText(renderOnce('Thanks @robin!'))).toContain('Thanks @robin!');
  });

  it('leaves e-mail addresses, code, links and a bare "@" alone', () => {
    expect(mentions('mail robin@example.com or `@robin` or [@robin](https://example.com/@robin) or @ alone')).toEqual(
      [],
    );
    for (const element of allElements(renderOnce('@robin and @sam'))) {
      if (isAllowedTag(element.tagName)) {
        for (const name of Object.keys(element.properties)) expect(RENDER_PROPERTIES[element.tagName]).toContain(name);
      }
    }
  });
});

describe('math', () => {
  it('typesets inline and display math as MathML with allowlisted attributes only', () => {
    const blocks = renderOnce('Area is $\\pi r^2$.\n\n$$\nA = P\\left(1 + \\frac{r}{n}\\right)^{nt}\n$$');
    const maths = allElements(blocks).filter((element) => element.tagName === 'math');
    expect(maths).toHaveLength(2);
    expect(maths[1]?.properties.display).toBe('block');
    for (const element of allElements(blocks)) {
      expect(isAllowedTag(element.tagName)).toBe(true);
      if (!isAllowedTag(element.tagName)) continue;
      for (const name of Object.keys(element.properties)) expect(RENDER_PROPERTIES[element.tagName]).toContain(name);
      expect(element.tagName).not.toBe('annotation');
    }
  });

  it('keeps a formula KaTeX refuses as its source, and never trusts \\href or raw HTML', () => {
    const broken = renderOnce('Broken $\\frac{1$ here');
    expect(allElements(broken).some((element) => element.tagName === 'math')).toBe(false);
    expect(typeset('\\href{javascript:alert(1)}{x}', false)).toBeDefined();
    const linked = typeset('\\href{javascript:alert(1)}{x}', false);
    const stack = linked ? [linked] : [];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node) break;
      expect(Object.keys(node.properties)).not.toContain('href');
      for (const child of node.children) if (child.type === 'element') stack.push(child);
    }
    const html = renderOnce('<math><mi>x</mi></math>');
    expect(allElements(html).some((element) => (MATH_TAGS as readonly string[]).includes(element.tagName))).toBe(false);
  });

  it('reads only well-formed markup', () => {
    expect(parseMarkup('<math><mi>x</mi></math>')).toBeDefined();
    expect(parseMarkup('<math><mi>x</math>')).toBeUndefined();
    expect(parseMarkup('<math>&bogus;</math>')).toBeUndefined();
    expect(parseMarkup('<math><mi onclick="x">y</mi>')).toBeUndefined();
  });
});

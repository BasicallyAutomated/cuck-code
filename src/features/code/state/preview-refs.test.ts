import { describe, expect, it } from 'vitest';
import {
  MAX_PREVIEW_REFERENCES,
  parseReference as referenceOf,
  previewRefs,
  referencesBlock,
  type PreviewReference,
  type ReferencesBlockWords,
} from './preview-refs.ts';

const WORDS: ReferencesBlockWords = {
  intro: 'intro',
  heading: (n, page, selector) => `ref ${String(n)} page \`${page}\` selector \`${selector}\``,
  element: (r, text) => `<${r.tag}>${text} ${String(r.rect.width)}x${String(r.rect.height)}`,
};

const sent = {
  page: 'docs/a.html',
  selector: 'main > h1.title',
  tag: 'h1',
  text: 'Hello',
  html: '<h1 class="title">Hello</h1>',
  rect: { x: 10, y: 20, width: 300, height: 40 },
  viewport: { width: 390, height: 844 },
};

describe('a reference from the page', () => {
  it('is read field by field', () => {
    expect(referenceOf(sent, 'r1')).toEqual({ id: 'r1', ...sent });
  });
  it('is refused when anything is off (the page is untrusted)', () => {
    expect(referenceOf({ ...sent, tag: 'h1 onclick=x' }, 'r')).toBeNull();
    expect(referenceOf({ ...sent, selector: '' }, 'r')).toBeNull();
    expect(referenceOf({ ...sent, rect: { ...sent.rect, x: 'far' } }, 'r')).toBeNull();
    expect(referenceOf({ ...sent, viewport: null }, 'r')).toBeNull();
    expect(referenceOf('h1', 'r')).toBeNull();
  });
  it('is cut to its limits', () => {
    const long = referenceOf({ ...sent, html: 'x'.repeat(5000), text: 'y'.repeat(5000) }, 'r');
    expect(long?.html.length).toBe(1200);
    expect(long?.text.length).toBe(400);
  });
});

describe('the block a message carries', () => {
  it('names the page, the selector and the element, and fences HTML that holds backticks', () => {
    const reference: PreviewReference = { id: 'r', ...sent, html: '<code>```js</code>' };
    const block = referencesBlock([reference], WORDS);
    expect(block).toContain('intro');
    expect(block).toContain('page `docs/a.html`');
    expect(block).toContain('selector `main > h1.title`');
    expect(block).toContain('<h1>Hello 300x40');
    expect(block).toContain('````html\n<code>```js</code>\n````');
    expect(referencesBlock([], WORDS)).toBe('');
  });
});

describe('the waiting list', () => {
  it('keeps one per element, the newest last, at most eight', () => {
    const project = 'p-test';
    previewRefs.clear(project);
    for (let n = 0; n < MAX_PREVIEW_REFERENCES + 3; n += 1)
      previewRefs.add(project, { id: String(n), ...sent, selector: `#e${String(n)}` });
    previewRefs.add(project, { id: 'again', ...sent, selector: '#e10' });
    const list = previewRefs.list(project);
    expect(list).toHaveLength(MAX_PREVIEW_REFERENCES);
    expect(list.at(-1)?.id).toBe('again');
    expect(list.filter((item) => item.selector === '#e10')).toHaveLength(1);
    previewRefs.clear(project);
    expect(previewRefs.list(project)).toHaveLength(0);
  });
});

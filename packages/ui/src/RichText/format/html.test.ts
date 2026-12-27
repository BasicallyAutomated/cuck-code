import { describe, expect, it } from 'vitest';
import type { RichTextNodeJson } from '../../lib/rich-text.ts';
import { looksLikeMarkdown } from './formats.ts';
import { toSafeHtml } from './html.ts';

const doc = (...content: RichTextNodeJson[]): RichTextNodeJson => ({ type: 'doc', content });
const text = (value: string, marks?: RichTextNodeJson['marks']): RichTextNodeJson => ({
  type: 'text',
  text: value,
  ...(marks === undefined ? {} : { marks }),
});
const paragraph = (...content: RichTextNodeJson[]): RichTextNodeJson => ({ type: 'paragraph', content });

describe('toSafeHtml', () => {
  it('writes the allowlisted tags with escaped text', () => {
    expect(
      toSafeHtml(
        doc(
          { type: 'heading', attrs: { level: 2 }, content: [text('A <b> & "c"')] },
          paragraph(text('bold', [{ type: 'bold' }]), text(' and '), text('code', [{ type: 'code' }])),
        ),
      ),
    ).toBe('<h2>A &lt;b&gt; &amp; &quot;c&quot;</h2><p><strong>bold</strong> and <code>code</code></p>');
  });

  it('keeps only http(s) and mailto links, and http(s) images', () => {
    const link = (href: string) => text('x', [{ type: 'link', attrs: { href } }]);
    expect(toSafeHtml(doc(paragraph(link('https://example.com/a"b'))))).toBe(
      '<p><a href="https://example.com/a%22b" rel="noopener noreferrer">x</a></p>',
    );
    expect(toSafeHtml(doc(paragraph(link('javascript:alert(1)'))))).toBe('<p>x</p>');
    expect(toSafeHtml(doc(paragraph({ type: 'image', attrs: { src: 'data:image/png;base64,AA', alt: 'pic' } })))).toBe(
      '<p>pic</p>',
    );
    expect(toSafeHtml(doc(paragraph({ type: 'image', attrs: { src: 'https://example.com/p.png', alt: 'pic' } })))).toBe(
      '<p><img src="https://example.com/p.png" alt="pic"></p>',
    );
  });

  it('writes raw markdown as text, never as markup', () => {
    expect(toSafeHtml(doc({ type: 'rawBlock', attrs: { source: '<script>alert(1)</script>' } }))).toBe(
      '<pre>&lt;script&gt;alert(1)&lt;/script&gt;</pre>',
    );
  });

  it('writes task lists, tables and code', () => {
    expect(
      toSafeHtml(
        doc(
          {
            type: 'taskList',
            content: [{ type: 'taskItem', attrs: { checked: true }, content: [paragraph(text('done'))] }],
          },
          {
            type: 'table',
            content: [
              {
                type: 'tableRow',
                content: [{ type: 'tableHeader', attrs: { align: 'center' }, content: [paragraph(text('h'))] }],
              },
              {
                type: 'tableRow',
                content: [{ type: 'tableCell', attrs: { align: null }, content: [paragraph(text('c'))] }],
              },
            ],
          },
          { type: 'codeBlock', attrs: { language: 'ts' }, content: [text('a < b')] },
        ),
      ),
    ).toBe(
      '<ul data-type="taskList"><li data-checked="true"><input type="checkbox" disabled checked> <p>done</p></li></ul>' +
        '<table><thead><tr><th align="center">h</th></tr></thead><tbody><tr><td>c</td></tr></tbody></table>' +
        '<pre><code class="language-ts">a &lt; b</code></pre>',
    );
  });

  it('is empty for an empty document', () => {
    expect(toSafeHtml(doc({ type: 'paragraph' }))).toBe('');
  });
});

describe('looksLikeMarkdown', () => {
  it.each([
    ['# Heading', true],
    ['- item', true],
    ['Some **bold** words', true],
    ['A [link](https://example.com)', true],
    ['Just a sentence, nothing more.', false],
    ['2 * 3 = 6', false],
  ])('%s → %s', (input, expected) => {
    expect(looksLikeMarkdown(input)).toBe(expected);
  });
});

import type { Root } from 'hast';
import { describe, expect, it } from 'vitest';
import { attributeName, escapeAttribute, escapeText, hastToHtml } from './html.ts';

describe('hastToHtml', () => {
  it('serializes elements, attributes and void elements', () => {
    const tree: Root = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'p',
          properties: { className: ['a', 'b'], dataCodeIndex: 2, ariaLabel: 'x', hidden: true, title: undefined },
          children: [
            { type: 'text', value: 'one' },
            { type: 'element', tagName: 'br', properties: {}, children: [] },
            { type: 'text', value: 'two' },
          ],
        },
      ],
    };
    expect(hastToHtml(tree)).toBe('<p class="a b" data-code-index="2" aria-label="x" hidden>one<br>two</p>');
  });

  it('escapes text and attribute values', () => {
    const tree: Root = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'a',
          properties: { href: 'https://example.com/?a=1&b="2"' },
          children: [{ type: 'text', value: '<script>alert(1)</script> & more' }],
        },
      ],
    };
    expect(hastToHtml(tree)).toBe(
      '<a href="https://example.com/?a=1&amp;b=&quot;2&quot;">&lt;script&gt;alert(1)&lt;/script&gt; &amp; more</a>',
    );
  });

  it('renders raw nodes as text and drops comments', () => {
    const tree: Root = {
      type: 'root',
      children: [
        { type: 'comment', value: 'hidden' },
        { type: 'text', value: 'shown' },
      ],
    };
    expect(hastToHtml(tree)).toBe('shown');
    expect(hastToHtml({ type: 'raw', value: '<b>bold</b>' })).toBe('&lt;b&gt;bold&lt;/b&gt;');
  });

  it('never emits an attribute or tag name HTML could misread', () => {
    const tree: Root = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'img src=x onerror=alert(1)',
          properties: {},
          children: [{ type: 'text', value: 'kept' }],
        },
        {
          type: 'element',
          tagName: 'span',
          properties: { 'x" onclick="y': 'z' },
          children: [],
        },
      ],
    };
    expect(hastToHtml(tree)).toBe('kept<span></span>');
  });

  it('maps property names to attribute names', () => {
    expect(attributeName('className')).toBe('class');
    expect(attributeName('htmlFor')).toBe('for');
    expect(attributeName('dataFootnoteRef')).toBe('data-footnote-ref');
    expect(attributeName('ariaDescribedBy')).toBe('aria-describedby');
    expect(attributeName('colSpan')).toBe('colspan');
    expect(escapeText('a<b>&')).toBe('a&lt;b&gt;&amp;');
    expect(escapeAttribute('"')).toBe('&quot;');
  });
});

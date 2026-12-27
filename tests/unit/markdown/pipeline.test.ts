/**
 * The worker pipeline's output contract: only allowlisted tags/properties, safe URLs, raw HTML as text,
 * `syn-*` highlighting, per-message ids — for ordinary and hostile input alike, in bounded time.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_DOCUMENT_CHARS, idPrefixFor } from '../../../src/workers/markdown/blocks.ts';
import { MAX_TREE_DEPTH } from '../../../src/workers/markdown/pipeline.ts';
import { MAX_MAIL_ADDRESS, isSpoofedLinkText, safeHref, safeImageSrc } from '../../../src/workers/markdown/policy.ts';
import { ALLOWED_CLASS, RENDER_PROPERTIES, isAllowedTag } from '../../../src/workers/markdown/schema.ts';
import type { HastBlock } from '../../../src/workers/markdown/protocol.ts';
import { allElements, blocksText, depthOf, renderOnce, textOf } from './helpers.ts';

const KEY = 'message-1';
const PREFIX = idPrefixFor(KEY);
const SAFE_URL = /^(?:https?:\/\/|mailto:)/;

/** Every element is allowlisted, carries only allowlisted properties with safe values. */
function expectSafe(blocks: readonly HastBlock[], prefix = PREFIX): void {
  for (const element of allElements(blocks)) {
    const tag = element.tagName;
    expect(isAllowedTag(tag), `tag <${tag}>`).toBe(true);
    if (!isAllowedTag(tag)) continue;
    for (const [name, value] of Object.entries(element.properties)) {
      expect(RENDER_PROPERTIES[tag], `<${tag} ${name}>`).toContain(name);
      if (name === 'className') {
        for (const token of value as string[]) expect(token).toMatch(ALLOWED_CLASS);
      }
      if (name === 'id') expect(String(value).startsWith(prefix)).toBe(true);
    }
    const href = element.properties.href;
    if (typeof href === 'string') {
      const footnote =
        element.properties['dataFootnoteRef'] === true || element.properties['dataFootnoteBackref'] === true;
      if (footnote) expect(href.startsWith(`#${prefix}`)).toBe(true);
      else expect(href).toMatch(SAFE_URL);
    }
    const src = element.properties.src;
    if (src !== undefined) expect(src).toMatch(/^https?:\/\//);
  }
}

const links = (blocks: readonly HastBlock[]) =>
  allElements(blocks).filter(
    (element) => element.tagName === 'a' && element.properties['dataFootnoteRef'] === undefined,
  );

describe('link and image policy', () => {
  it.each([
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'jav&#x61;script:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    '/relative/path',
    '#anchor',
    'https://good.example@evil.example/',
    '//evil.example/x',
  ])('renders [x](%s) as text', (url) => {
    const blocks = renderOnce(`before [click](${url}) after`, KEY);
    expect(links(blocks)).toHaveLength(0);
    expect(blocksText(blocks)).toContain('click');
    expectSafe(blocks);
  });

  it('keeps http(s) links (normalized) and reduces mailto to address, subject and body', () => {
    const blocks = renderOnce(
      '[a](https://example.com/x?y=1) [b](mailto:someone@example.com?subject=Hi&body=Yo&cc=evil@x.example&bcc=b@x.example)',
      KEY,
    );
    expect(links(blocks).map((link) => link.properties.href)).toEqual([
      'https://example.com/x?y=1',
      'mailto:someone@example.com?subject=Hi&body=Yo',
    ]);
  });

  it('rejects malformed mailto addresses', () => {
    expect(safeHref('mailto:not-an-address')).toBeUndefined();
    expect(safeHref('mailto:a@b.example,c@d.example')).toBeUndefined();
    expect(safeHref('mailto:a@b.example')).toBe('mailto:a@b.example');
    expect(safeHref('mailto:x.y@sub.example.org')).toBe('mailto:x.y@sub.example.org');
    // Empty domain labels.
    expect(safeHref('mailto:a@b..com')).toBeUndefined();
    expect(safeHref('mailto:a@.com')).toBeUndefined();
    expect(safeHref('mailto:a@b.')).toBeUndefined();
    // Longer than any address can be.
    const long = `${'a'.repeat(MAX_MAIL_ADDRESS)}@b.example`;
    expect(safeHref(`mailto:${long}`)).toBeUndefined();
  });

  it('decodes named character references beyond the common few', () => {
    // The worker bundle must decode all ~2,100 names (see the real-worker test in tests/browser/markdown).
    const blocks = renderOnce('caf&eacute; &Auml; &alpha; &copy; &hellip; &zwj;x &notanentity;', KEY);
    expect(blocksText(blocks)).toBe('café Ä α © … \u200Dx &notanentity;');
  });

  it('rejects a mailto: with a long run of dots in linear time', () => {
    // The old domain pattern backtracked over every split of the run (≈ 1.3 s for 40 000 dots). Each case is timed
    // against an input of the same length that cannot backtrack (best of three each): a busy machine slows both
    // alike, so the bound holds under load and still catches a quadratic pattern by orders of magnitude.
    const best = (run: () => void): number =>
      Math.min(
        ...[0, 1, 2].map(() => {
          const started = performance.now();
          run();
          return performance.now() - started;
        }),
      );
    const linear = (pathological: () => void, plain: () => void): void => {
      const slow = best(pathological);
      const baseline = best(plain);
      expect(slow, `${slow.toFixed(1)} ms vs ${baseline.toFixed(1)} ms for a plain input`).toBeLessThan(
        baseline * 10 + 25,
      );
    };
    for (const run of ['.'.repeat(50_000), 'b.'.repeat(25_000), `${'b.'.repeat(25_000)}.`]) {
      expect(safeHref(`mailto:a@${run}%20`)).toBeUndefined();
      expect(safeHref(`mailto:${run}@b.example`)).toBeUndefined();
      const plain = 'b'.repeat(run.length);
      linear(
        () => safeHref(`mailto:a@${run}%20`),
        () => safeHref(`mailto:a@${plain}%20`),
      );
      linear(
        () => safeHref(`mailto:${run}@b.example`),
        () => safeHref(`mailto:${plain}@b.example`),
      );
    }
    const blocks = renderOnce(`Contact [support](mailto:a@${'.'.repeat(40_000)}%20) please.`, KEY);
    expect(links(blocks)).toHaveLength(0);
    linear(
      () => renderOnce(`Contact [support](mailto:a@${'.'.repeat(40_000)}%20) please.`, `${KEY}-dots`),
      () => renderOnce(`Contact [support](mailto:a@${'b'.repeat(40_000)}%20) please.`, `${KEY}-plain`),
    );
  });

  it('shows the real destination when the text is a URL for another host', () => {
    const blocks = renderOnce('[https://bank.example/login](https://evil.example/phish)', KEY);
    expect(textOf(links(blocks)[0] ?? { type: 'text', value: '' })).toBe('https://evil.example/phish');
    expect(isSpoofedLinkText('www.example.com', 'https://example.com/')).toBe(false);
    expect(isSpoofedLinkText('docs', 'https://example.com/')).toBe(false);
    expect(isSpoofedLinkText('example.com', 'https://other.example/')).toBe(true);
  });

  it('offers only http(s) images, never inside links', () => {
    expect(safeImageSrc('https://i.example/a.png')).toBe('https://i.example/a.png');
    expect(safeImageSrc('data:image/png;base64,AAAA')).toBeUndefined();
    const blocks = renderOnce(
      '![ok](https://i.example/a.png) ![bad](ftp://x.example/b.png) [![nested](https://i.example/c.png)](https://l.example)',
      KEY,
    );
    const images = allElements(blocks).filter((element) => element.tagName === 'img');
    expect(images.map((image) => image.properties.src)).toEqual(['https://i.example/a.png']);
    expect(images[0]?.properties['dataImageIndex']).toBe(0);
    expect(blocksText(blocks)).toContain('bad');
    expect(blocksText(blocks)).toContain('nested');
  });

  it('autolinks and reference links follow the same policy', () => {
    const blocks = renderOnce(
      'see www.example.com and <https://a.example> and [r] [bad]\n\n[r]: https://r.example\n[bad]: javascript:alert(1)\n',
      KEY,
    );
    expect(links(blocks).map((link) => link.properties.href)).toEqual([
      'http://www.example.com/',
      'https://a.example/',
      'https://r.example/',
    ]);
    expectSafe(blocks);
  });
});

describe('raw HTML and structure', () => {
  it('shows raw HTML as literal text', () => {
    const blocks = renderOnce(
      '<script>alert(1)</script>\n\nInline <b onclick="x()">b</b> and <img src=x onerror=alert(1)>',
      KEY,
    );
    const tags = allElements(blocks).map((element) => element.tagName);
    expect(tags).not.toContain('script');
    expect(tags).not.toContain('b');
    expect(blocksText(blocks)).toContain('<script>alert(1)</script>');
    expect(blocksText(blocks)).toContain('<b onclick="x()">');
    expectSafe(blocks);
  });

  it('renders task lists with data hooks instead of class names', () => {
    const [block] = renderOnce('- [x] done\n- [ ] open', KEY);
    const elements = allElements(block ? [block] : []);
    expect(elements.find((element) => element.tagName === 'ul')?.properties).toEqual({ dataTaskList: true });
    expect(elements.filter((element) => element.tagName === 'input').map((input) => input.properties)).toEqual([
      { checked: true },
      { checked: false },
    ]);
    expect(
      elements.filter((element) => element.tagName === 'li').every((li) => li.properties['dataTaskItem'] === true),
    ).toBe(true);
  });

  it('caps nesting depth instead of overflowing the stack', () => {
    const blocks = renderOnce(`${'> '.repeat(5_000)}deep`, KEY);
    expect(blocksText(blocks)).toContain('deep');
    for (const block of blocks) expect(depthOf(block.hast)).toBeLessThanOrEqual(MAX_TREE_DEPTH + 4);
  });

  it('renders oversized documents as plain text blocks', () => {
    const line = 'x'.repeat(99);
    const text = `${line}\n`.repeat(Math.ceil(MAX_DOCUMENT_CHARS / 100) + 10);
    const blocks = renderOnce(text, KEY);
    expect(blocks.length).toBeGreaterThan(1);
    expect(new Set(allElements(blocks).map((element) => element.tagName))).toEqual(new Set(['p', 'br']));
  });
});

describe('highlighting', () => {
  it('maps highlight.js scopes onto syn-* classes only', () => {
    const blocks = renderOnce('```ts\nclass A { f(x: number): string { return `v${x}`; } } // done\n```', KEY);
    const spans = allElements(blocks).filter((element) => element.tagName === 'span');
    expect(spans.length).toBeGreaterThan(3);
    for (const span of spans)
      for (const token of span.properties.className ?? []) expect(token).toMatch(/^syn-[a-zA-Z]+$/);
    // Flat: highlight spans never nest.
    for (const span of spans) expect(span.children.every((child) => child.type === 'text')).toBe(true);
  });

  it('keeps unknown or unsafe languages unhighlighted', () => {
    const [unknown] = renderOnce('```not-a-language\nlet x = 1\n```', KEY);
    expect(unknown?.hast.data?.markdownGroup?.language).toBe('not-a-language');
    expect(allElements(unknown ? [unknown] : []).filter((element) => element.tagName === 'span')).toHaveLength(0);
    const [unsafe] = renderOnce('```js" onload="x\nlet x = 1\n```', KEY);
    expect(unsafe?.hast.data?.markdownGroup?.language).toBeUndefined();
  });

  it('nested fences become pre blocks with their raw code', () => {
    const [block] = renderOnce('- item\n\n  ```js\n  const a = 1;\n  ```', KEY);
    const pre = allElements(block ? [block] : []).find((element) => element.tagName === 'pre');
    expect(pre?.properties).toEqual({ dataLanguage: 'js', dataCodeIndex: 0 });
    expect(block?.codeTexts).toEqual(['const a = 1;']);
  });
});

describe('footnotes', () => {
  const doc = 'Alpha[^b] beta[^a] gamma[^b].\n\n[^a]: Note A.\n[^b]: Note B.\n';

  it('numbers by first reference and links both ways with namespaced ids', () => {
    const blocks = renderOnce(doc, KEY);
    const refs = allElements(blocks).filter((element) => element.properties['dataFootnoteRef'] === true);
    expect(refs.map((ref) => [ref.properties['dataFootnoteNumber'], ref.properties.href, ref.properties.id])).toEqual([
      ['1', `#${PREFIX}fn-1`, `${PREFIX}fnref-0-1`],
      ['2', `#${PREFIX}fn-2`, `${PREFIX}fnref-0-2`],
      ['1', `#${PREFIX}fn-1`, `${PREFIX}fnref-0-3`],
    ]);
    const section = blocks[blocks.length - 1];
    const items = allElements(section ? [section] : []).filter((element) => element.tagName === 'li');
    expect(items.map((item) => item.properties.id)).toEqual([`${PREFIX}fn-1`, `${PREFIX}fn-2`]);
    expect(textOf(items[0] ?? { type: 'text', value: '' })).toContain('Note B.');
    const backrefs = allElements(section ? [section] : []).filter(
      (element) => element.properties['dataFootnoteBackref'] === true,
    );
    expect(
      backrefs.map((backref) => [
        backref.properties.href,
        backref.properties['dataFootnoteNumber'],
        backref.properties.ariaLabel,
      ]),
    ).toEqual([
      [`#${PREFIX}fnref-0-1`, '1', 'Back to reference 1'],
      [`#${PREFIX}fnref-0-3`, '1-2', 'Back to reference 1-2'],
      [`#${PREFIX}fnref-0-2`, '2', 'Back to reference 2'],
    ]);
    const label = allElements(section ? [section] : []).find((element) => element.tagName === 'h2');
    expect(label?.properties).toEqual({ id: `${PREFIX}fnlabel`, dataFootnoteLabel: true });
    expect(refs[0]?.properties.ariaDescribedBy).toEqual([`${PREFIX}fnlabel`]);
  });

  it('gives every message its own id namespace', () => {
    const ids = (key: string) =>
      allElements(renderOnce(doc, key))
        .map((element) => element.properties.id)
        .filter((id): id is string => typeof id === 'string');
    const first = ids('message-a');
    const second = ids('message-b');
    expect(first.length).toBeGreaterThan(0);
    expect(first.filter((id) => second.includes(id))).toEqual([]);
  });

  it('renders a call without a definition as its literal text', () => {
    const blocks = renderOnce('Text[^missing] here.', KEY);
    expect(blocksText(blocks)).toContain('[^missing]');
    expect(allElements(blocks).some((element) => element.tagName === 'sup')).toBe(false);
  });
});

const HOSTILE_TOKENS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<iframe srcdoc="<script>">',
  '<meta http-equiv="refresh" content="0;url=https://evil.example">',
  '<link rel="stylesheet" href="https://evil.example/x.css">',
  '<title>x</title>',
  '<style>*{}</style>',
  '<a href="javascript:alert(1)">x</a>',
  '<svg onload=alert(1)>',
  '[x](javascript:alert(1))',
  '[x](data:text/html,x)',
  '[x](vbscript:x)',
  '![i](javascript:x)',
  '[r]: javascript:alert(1)\n',
  '[r]',
  '[^1]',
  '[^1]: note\n',
  '```html\n<script>x</script>\n```\n',
  '`code`',
  '*',
  '**',
  '_',
  '~~',
  '[',
  ']',
  '(',
  ')',
  '!',
  '<',
  '>',
  '> ',
  '- ',
  '1. ',
  '| a | b |\n| - | - |\n',
  '\n',
  '\n\n',
  ' ',
  'word',
  'https://example.com',
  'www.example.com',
  'mailto:a@b.example',
  '&#106;avascript:',
  '\\',
  '<!-- c -->',
  '---\n',
  '# ',
];

describe('hostile input (property)', () => {
  it('never produces unsafe output', () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(fc.constantFrom(...HOSTILE_TOKENS), fc.string({ maxLength: 8 })), { maxLength: 60 }),
        (tokens) => {
          expectSafe(renderOnce(tokens.join(''), KEY));
        },
      ),
      { numRuns: 300 },
    );
  });

  it.each([
    ['nested image openers', `${'!['.repeat(3_000)}a${'](b)'.repeat(3_000)}`],
    ['nested link openers', `${'['.repeat(3_000)}a${'](b)'.repeat(3_000)}`],
    ['emphasis bomb', `${'*'.repeat(3_000)}a${'*'.repeat(3_000)}`],
    ['unmatched closers', 'a* '.repeat(10_000)],
    ['unclosed destinations', 'a](b '.repeat(5_000)],
    ['wide table', `|${'a|'.repeat(5_000)}\n|${'-|'.repeat(5_000)}\n|${'b|'.repeat(5_000)}\n`],
    ['nested emphasis', '*a **b '.repeat(5_000)],
    ['unmatched strikethrough', 'a~~ '.repeat(10_000)],
    // One `[` left open makes GFM's e-mail autolink check walk back to it from every later word.
    ['unclosed bracket before long text', `[ ${'word '.repeat(12_000)}`],
    ['unclosed bracket before many lines', `[ start\n${'word more\n'.repeat(6_000)}`],
    ['nested links on many lines', `${'['.repeat(32)}a${'](b)'.repeat(32)}\n`.repeat(600)],
    ['matched pairs in one paragraph', 'x [ ] **y** _z_\n'.repeat(6_000)],
  ])('renders %s in bounded time', (_name, input) => {
    const started = performance.now();
    const blocks = renderOnce(input, KEY);
    expect(performance.now() - started).toBeLessThan(5_000);
    expectSafe(blocks);
  });
});

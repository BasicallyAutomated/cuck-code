/**
 * hast → React adapter and MarkdownBlocks (jsdom): UI-library rendering of every construct, the closed
 * allowlist (a fast-check property over hostile trees: unknown tags become text, no style/handlers, no
 * unsafe URLs, bounded depth), in-row footnote navigation, task markers and list semantics, the "Load
 * image" flow (blob-URL lifetime, focus never dropped to the body, failures announced), and memoized
 * blocks.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import type { Element, ElementContent, Root, RootContent } from 'hast';
import { Profiler, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_RENDER_DEPTH, convertBlock, toSafeTree } from '../../../src/app/markdown/convert.ts';
import { ALLOWED_CLASS, ALLOWED_TAGS, RENDER_PROPERTIES, isAllowedTag } from '../../../src/workers/markdown/schema.ts';
import {
  MarkdownBlocks,
  MarkdownImageContext,
  MarkdownUiStateContext,
  createInProcessMarkdownClient,
  type MarkdownImageSource,
  type MarkdownUiState,
  type RenderedBlock,
  type RenderedMessage,
} from '../../../src/app/markdown/index.ts';
import { UiProvider } from '@cuckcode/ui';
import { STRINGS } from './helpers.ts';

const client = createInProcessMarkdownClient({ strings: STRINGS, catalogHash: 'test' });

async function rendered(markdown: string, key = 'm'): Promise<RenderedMessage> {
  await client.renderMessages([{ key, content: markdown, conversationId: 'c' }]);
  const message = client.store.get(key);
  if (!message) throw new Error('not rendered');
  return message;
}

function mount(message: RenderedMessage, providers: (children: ReactNode) => ReactNode = (c) => c) {
  return render(<UiProvider>{providers(<MarkdownBlocks message={message} />)}</UiProvider>);
}

afterEach(() => {
  cleanup();
});

describe('MarkdownBlocks', () => {
  it('renders constructs through the UI library, headings shifted below the page structure', async () => {
    const message = await rendered(
      '# Title\n\nSome **bold**, *em*, ~~del~~ and `code`.\n\n> quoted\n\n---\n\n| a | b |\n| - | :-: |\n| 1 | 2 |\n\n```ts\nconst x = 1;\n```\n',
    );
    const { container } = mount(message);
    expect(screen.getByRole('heading', { level: 3, name: 'Title' })).toBeInTheDocument();
    expect(container.querySelector('h1, h2')).toBeNull();
    expect(container.querySelector('strong')?.textContent).toBe('bold');
    expect(container.querySelector('del')?.textContent).toBe('del');
    expect(container.querySelector('blockquote')?.textContent).toContain('quoted');
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'a' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '2' })).toBeInTheDocument();
    // The fence: one CodeBlock region named after its language, with highlighted spans.
    const code = container.querySelector('pre code');
    expect(code?.textContent).toBe('const x = 1;\n');
    expect(code?.querySelector('.syn-keyword')?.textContent).toBe('const');
    expect(container.querySelector('[style]:not([data-ui])')).toBeNull();
  });

  it('opens links as external links and never renders unsafe URLs as links', async () => {
    const message = await rendered('[safe](https://example.com/a) and [bad](javascript:alert(1))');
    mount(message);
    const link = screen.getByRole('link', { name: /safe/ });
    expect(link).toHaveAttribute('href', 'https://example.com/a');
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.queryByRole('link', { name: /bad/ })).toBeNull();
    expect(screen.getByText(/bad/)).toBeInTheDocument();
  });

  it('moves focus between footnote calls and notes inside the row', async () => {
    const message = await rendered('Claim[^1].\n\n[^1]: Source.\n');
    const { container } = mount(message);
    const call = screen.getByRole('button', { name: '1' });
    fireEvent.click(call);
    const note = container.querySelector('li[id$="fn-1"]');
    expect(note).not.toBeNull();
    expect(document.activeElement).toBe(note);
    fireEvent.click(screen.getByRole('button', { name: 'Back to reference 1' }));
    expect(document.activeElement).toBe(call);
    // The section label is announced (described-by) but visually hidden.
    expect(call.getAttribute('aria-describedby')).toMatch(/fnlabel$/);
  });

  it('marks task items for assistive technology without interactive checkboxes', async () => {
    const message = await rendered('- [x] done\n- [ ] open');
    const { container } = mount(message);
    expect(container.querySelector('input')).toBeNull();
    expect(screen.getByText('Completed:')).toBeInTheDocument();
    expect(screen.getByText('Not completed:')).toBeInTheDocument();
    // Marker-less lists lose their semantics in WebKit unless the role is explicit.
    expect(container.querySelector('ul')?.getAttribute('role')).toBe('list');
  });

  it('keeps list semantics on long (chunked) task lists, and leaves other lists alone', async () => {
    const tasks = Array.from({ length: 200 }, (_, i) => `- [ ] task number ${String(i)} with a few more words`).join(
      '\n',
    );
    const { container } = mount(await rendered(`${tasks}\n\n1. plain\n2. list`, 'tasks'));
    const lists = [...container.querySelectorAll('ul, ol')];
    expect(lists.map((list) => [list.tagName, list.getAttribute('role')])).toEqual([
      ['UL', 'list'],
      ['OL', null],
    ]);
    expect(lists[0]?.querySelectorAll(':scope > li')).toHaveLength(200);
  });

  it('turns unknown elements into text and drops properties outside the allowlist', () => {
    const hast: Root = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'p',
          properties: { style: 'color:red', onClick: 'x()', id: 'nope', className: ['evil'] },
          children: [
            { type: 'element', tagName: 'script', properties: {}, children: [{ type: 'text', value: 'alert(1)' }] },
            { type: 'element', tagName: 'meta', properties: { httpEquiv: ['refresh'] }, children: [] },
            {
              type: 'element',
              tagName: 'span',
              properties: { className: ['syn-keyword', 'evil'] },
              children: [{ type: 'text', value: 'kw' }],
            },
          ],
        },
      ],
    };
    const { block } = convertBlock({ ordinal: 0, hash: 'h', hast, codeTexts: [] }, true);
    const { container } = render(<>{block.element}</>);
    expect(container.querySelector('script, meta')).toBeNull();
    expect(container.textContent).toBe('alert(1)kw');
    const paragraph = container.querySelector('p');
    expect(paragraph?.getAttribute('style')).toBeNull();
    expect(paragraph?.getAttribute('id')).toBeNull();
    expect(container.querySelector('span')?.className).toBe('syn-keyword');
  });

  it('renders chunked groups as one container each (one list, one table, one code block)', async () => {
    const items = Array.from({ length: 150 }, (_, i) => `${String(i + 1)}. item number ${String(i)} with a few words`);
    const rows = Array.from({ length: 180 }, (_, i) => `| row ${String(i)} | cell text here | more |`);
    const lines = Array.from({ length: 70 }, (_, i) => `let v${String(i)} = ${String(i)};`);
    const message = await rendered(
      `${items.join('\n')}\n\n| a | b | c |\n| - | - | - |\n${rows.join('\n')}\n\n\`\`\`js\n${lines.join('\n')}\n\`\`\`\n`,
      'groups',
    );
    expect(message.blocks.length).toBeGreaterThan(5);
    const { container } = mount(message);
    expect(container.querySelectorAll('ol')).toHaveLength(1);
    expect(container.querySelectorAll('ol > li')).toHaveLength(150);
    expect(container.querySelectorAll('table')).toHaveLength(1);
    expect(container.querySelectorAll('thead')).toHaveLength(1);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(180);
    expect(container.querySelectorAll('pre')).toHaveLength(1);
    expect(container.querySelector('pre code')?.textContent).toBe(`${lines.join('\n')}\n`);
  });

  it('renders a fence nested in a list as its own code block', async () => {
    const message = await rendered('- step one\n\n  ```sh\n  echo hi\n  ```\n- step two', 'nested');
    const { container } = mount(message);
    expect(container.querySelector('li pre code')?.textContent).toBe('echo hi\n');
  });

  it('renders the plain fallback as text', () => {
    const message: RenderedMessage = {
      key: 'p',
      status: 'plain',
      rev: 1,
      blocks: [],
      plainText: '# not *parsed*',
      streaming: false,
    };
    const { container } = mount(message);
    expect(container.textContent).toBe('# not *parsed*');
    expect(container.querySelector('h3, em')).toBeNull();
  });

  it('re-renders only blocks whose objects changed', () => {
    const renders = new Map<string, number>();
    const counted = (id: string): RenderedBlock['element'] =>
      createElement(Profiler, {
        id,
        onRender: () => {
          renders.set(id, (renders.get(id) ?? 0) + 1);
        },
        children: createElement('p', null, id),
      });
    const a: RenderedBlock = { ordinal: 0, element: counted('a'), stable: true, codeTexts: [] };
    const b: RenderedBlock = { ordinal: 1, element: counted('b'), stable: false, codeTexts: [] };
    const message = (blocks: readonly RenderedBlock[], rev: number): RenderedMessage => ({
      key: 'r',
      status: 'ready',
      rev,
      blocks,
      plainText: '',
      streaming: true,
    });
    const view = render(<MarkdownBlocks message={message([a, b], 1)} />);
    const b2: RenderedBlock = { ordinal: 1, element: counted('b'), stable: false, codeTexts: [] };
    view.rerender(<MarkdownBlocks message={message([a, b2], 2)} />);
    expect(renders.get('a')).toBe(1);
    expect(renders.get('b')).toBe(2);
  });
});

describe('remote images', () => {
  const createObjectURL = vi.fn(() => 'blob:test/1');
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows a placeholder and loads through the image source only on request; revokes on unmount', async () => {
    const fetchImage = vi.fn<MarkdownImageSource['fetchImage']>(() =>
      Promise.resolve(new Blob(['x'], { type: 'image/png' })),
    );
    const message = await rendered('![A chart](https://images.example/chart.png)', 'img');
    const view = mount(message, (children) => (
      <MarkdownImageContext value={{ fetchImage }}>{children}</MarkdownImageContext>
    ));
    expect(fetchImage).not.toHaveBeenCalled();
    expect(screen.getByText('Image from images.example')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Load image/ }));
      await Promise.resolve();
    });
    expect(fetchImage).toHaveBeenCalledWith(
      'https://images.example/chart.png',
      expect.objectContaining({ signal: expect.any(AbortSignal) as unknown }),
    );
    const image = await screen.findByRole('img', { name: 'A chart' });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(image.style.getPropertyValue('--_image')).toBe('url("blob:test/1")');
    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test/1');
  });

  it('reloads a previously loaded image after a remount when UI state is provided', async () => {
    const values = new Map<string, number>();
    const uiState: MarkdownUiState = {
      get: (rowKey, slot) => values.get(`${rowKey}|${slot}`),
      set: (rowKey, slot, value) => values.set(`${rowKey}|${slot}`, value),
    };
    const fetchImage = vi.fn<MarkdownImageSource['fetchImage']>(() =>
      Promise.resolve(new Blob(['x'], { type: 'image/png' })),
    );
    const message = await rendered('![pic](https://images.example/p.png)', 'img2');
    const providers = (children: ReactNode) => (
      <MarkdownUiStateContext value={uiState}>
        <MarkdownImageContext value={{ fetchImage }}>{children}</MarkdownImageContext>
      </MarkdownUiStateContext>
    );
    const first = mount(message, providers);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Load image/ }));
      await Promise.resolve();
    });
    await screen.findByRole('img', { name: 'pic' });
    first.unmount();
    mount(message, providers);
    await screen.findByRole('img', { name: 'pic' });
    expect(fetchImage).toHaveBeenCalledTimes(2);
  });

  it('reports a failed load, announces it, and offers a retry on the same (focused) button', async () => {
    const fetchImage = vi.fn<MarkdownImageSource['fetchImage']>(() => Promise.reject(new Error('proxy error')));
    const message = await rendered('![x](https://images.example/x.png)', 'img3');
    const view = mount(message, (children) => (
      <MarkdownImageContext value={{ fetchImage }}>{children}</MarkdownImageContext>
    ));
    const button = screen.getByRole('button', { name: /Load image/ });
    button.focus();
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });
    const visible = await screen.findAllByText('The image could not be loaded.');
    const announcer = view.container.ownerDocument.querySelector('[data-ui="announcer"]');
    expect(announcer?.textContent).toContain('The image could not be loaded.');
    expect(visible.some((node) => announcer?.contains(node) !== true)).toBe(true);
    expect(screen.getByRole('button', { name: /Try again/ })).toBe(button);
    expect(document.activeElement).toBe(button);
  });

  it('moves focus to the loaded image when the button had it, never to the body', async () => {
    const fetchImage = vi.fn<MarkdownImageSource['fetchImage']>(() =>
      Promise.resolve(new Blob(['x'], { type: 'image/png' })),
    );
    const message = await rendered('![A chart](https://images.example/chart.png)', 'img4');
    mount(message, (children) => <MarkdownImageContext value={{ fetchImage }}>{children}</MarkdownImageContext>);
    const button = screen.getByRole('button', { name: /Load image/ });
    button.focus();
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });
    const image = await screen.findByRole('img', { name: 'A chart' });
    expect(document.activeElement).toBe(image);
    expect(image.getAttribute('tabindex')).toBe('-1');
  });

  it('leaves focus alone when the button did not have it', async () => {
    const fetchImage = vi.fn<MarkdownImageSource['fetchImage']>(() =>
      Promise.resolve(new Blob(['x'], { type: 'image/png' })),
    );
    const message = await rendered('![Other](https://images.example/o.png)', 'img5');
    mount(message, (children) => <MarkdownImageContext value={{ fetchImage }}>{children}</MarkdownImageContext>);
    const before = document.activeElement;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Load image/ }));
      await Promise.resolve();
    });
    await screen.findByRole('img', { name: 'Other' });
    expect(document.activeElement).toBe(before);
  });
});

// ── the allowlist under hostile trees ────────────────────────────────────────────────────────────

const HOSTILE_TAGS = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'meta',
  'link',
  'title',
  'base',
  'form',
  'button',
  'svg',
  'math',
  'template',
  'video',
  'div',
  'textarea',
  'select',
] as const;
const PROPERTY_NAMES = [
  'style',
  'onClick',
  'onclick',
  'onError',
  'onLoad',
  'href',
  'src',
  'id',
  'className',
  'dangerouslySetInnerHTML',
  'ariaDescribedBy',
  'ariaLabel',
  'dataFootnoteRef',
  'dataFootnoteBackref',
  'dataFootnoteNumber',
  'checked',
  'start',
  'align',
  'alt',
  'dataCodeIndex',
  'dataLanguage',
  'dataImageIndex',
  'srcDoc',
  'formAction',
  'xlinkHref',
  'tabIndex',
  'contentEditable',
] as const;
const VALUES = fc.oneof(
  fc.string({ maxLength: 12 }),
  fc.constantFrom(
    'javascript:alert(1)',
    'JaVaScRiPt:x',
    'data:text/html,<script>x</script>',
    'vbscript:x',
    'https://ok.example/a',
    '#fn-1',
    'syn-keyword',
    'language-js',
    'evil',
    'color:red',
  ),
  fc.integer(),
  fc.boolean(),
  fc.array(fc.constantFrom('syn-string', 'evil', 'language-ts', 'x y', 'syn-'), { maxLength: 3 }),
  fc.constant(null),
  fc.dictionary(fc.string({ maxLength: 4 }), fc.string({ maxLength: 4 }), { maxKeys: 2 }),
);

const { node: hostileNode } = fc.letrec<{ node: RootContent; element: Element }>((tie) => ({
  node: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    fc.string({ maxLength: 8 }).map((value): RootContent => ({ type: 'text', value })),
    fc.string({ maxLength: 8 }).map((value): RootContent => ({ type: 'comment', value })),
    fc
      .string({ maxLength: 8 })
      .map((value) => ({ type: 'raw', value: `<script>${value}</script>` }) as unknown as RootContent),
    tie('element'),
  ),
  element: fc
    .record({
      tagName: fc.oneof(
        fc.constantFrom(...ALLOWED_TAGS),
        fc.constantFrom(...HOSTILE_TAGS),
        fc.string({ maxLength: 6 }),
      ),
      properties: fc.dictionary(fc.oneof(fc.constantFrom(...PROPERTY_NAMES), fc.string({ maxLength: 6 })), VALUES, {
        maxKeys: 4,
      }),
      children: fc.array(tie('node'), { maxLength: 4 }),
    })
    .map((element) => ({ type: 'element', ...element }) as unknown as Element),
}));

function* walk(
  node: Root | ElementContent,
  depth = 0,
): Generator<{ readonly element: Element; readonly depth: number }> {
  if (node.type === 'element') yield { element: node, depth };
  if (node.type === 'element' || node.type === 'root') {
    for (const child of node.children) if (child.type !== 'doctype') yield* walk(child, depth + 1);
  }
}

describe('allowlist (property)', () => {
  it('lets only allowlisted tags, properties and classes through, at a bounded depth', () => {
    fc.assert(
      fc.property(fc.array(hostileNode, { maxLength: 6 }), (children) => {
        const { root } = toSafeTree({ type: 'root', children }, ['code']);
        for (const { element, depth } of walk(root)) {
          expect(isAllowedTag(element.tagName)).toBe(true);
          const allowed = new Set<string>([
            ...RENDER_PROPERTIES[element.tagName as keyof typeof RENDER_PROPERTIES],
            'dataCode',
          ]);
          for (const [name, value] of Object.entries(element.properties)) {
            expect(allowed.has(name), `${element.tagName}.${name}`).toBe(true);
            expect(['string', 'number', 'boolean'].includes(typeof value) || Array.isArray(value)).toBe(true);
            if (name === 'className') for (const token of value as string[]) expect(token).toMatch(ALLOWED_CLASS);
          }
          expect(depth).toBeLessThanOrEqual(MAX_RENDER_DEPTH + 1);
        }
      }),
      { numRuns: 400 },
    );
  });

  it('renders hostile trees with no script, no handlers, no inline style and no unsafe URL', () => {
    fc.assert(
      fc.property(fc.array(hostileNode, { maxLength: 5 }), (children) => {
        const { block } = convertBlock(
          { ordinal: 0, hash: 'h', hast: { type: 'root', children }, codeTexts: [] },
          true,
        );
        const view = render(<UiProvider>{block.element}</UiProvider>);
        const html = view.container;
        expect(
          html.querySelector('script, iframe, object, embed, meta, link, title, base, form, textarea, select'),
        ).toBeNull();
        for (const element of html.querySelectorAll('*')) {
          for (const attribute of element.attributes) {
            expect(attribute.name.startsWith('on'), `${element.tagName} ${attribute.name}`).toBe(false);
            if (attribute.name === 'href' || attribute.name === 'src') {
              expect(attribute.value).not.toMatch(/^\s*(?:javascript|data|vbscript):/i);
            }
          }
          if (element.hasAttribute('style')) expect(element.closest('[data-ui]')).not.toBeNull();
        }
        view.unmount();
      }),
      { numRuns: 120 },
    );
  });

  it('turns nesting deeper than the render cap into text', () => {
    let deepest: Element = {
      type: 'element',
      tagName: 'em',
      properties: {},
      children: [{ type: 'text', value: 'core' }],
    };
    for (let i = 0; i < 300; i++)
      deepest = { type: 'element', tagName: i % 2 === 0 ? 'strong' : 'em', properties: {}, children: [deepest] };
    const { root } = toSafeTree({ type: 'root', children: [deepest] }, []);
    expect(Math.max(...[...walk(root)].map((entry) => entry.depth))).toBeLessThanOrEqual(MAX_RENDER_DEPTH + 1);
    const { block } = convertBlock(
      { ordinal: 0, hash: 'h', hast: { type: 'root', children: [deepest] }, codeTexts: [] },
      true,
    );
    const { container } = render(<>{block.element}</>);
    expect(container.textContent).toBe('core');
  });
});

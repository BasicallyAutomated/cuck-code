/** The site's content pipeline: the html template, markdown, the OpenAPI reader, search, links and budgets. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkLinks } from '../scripts/check-links.ts';
import { measureBudgets } from '../scripts/check-budgets.ts';
import { expandBreakpoints } from '../scripts/plugin.ts';
import { linkResolver } from '../src/docs.ts';
import { html, toString, trusted } from '../src/html.ts';
import { renderMarkdown } from '../src/markdown.ts';
import { readApiReference, typeLabel } from '../src/openapi.ts';
import { search, type SearchEntry } from '../src/search.ts';
import { fill, slugify } from '../src/text.ts';

describe('html', () => {
  it('escapes every value unless it is SafeHtml', () => {
    const value = '<img src=x onerror="alert(1)">';
    expect(toString(html`<p title="${value}">${value}</p>`)).toBe(
      '<p title="&lt;img src=x onerror=&quot;alert(1)&quot;&gt;">&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p>',
    );
    expect(toString(html`<div>${[html`<b>a</b>`, 'b', null, false]}</div>`)).toBe('<div><b>a</b>b</div>');
    expect(toString(html`${trusted('<i>x</i>')}`)).toBe('<i>x</i>');
  });

  it('fills copy and refuses an unknown placeholder', () => {
    expect(fill('{appName} – {page}', { appName: 'A', page: 'B' })).toBe('A – B');
    expect(() => fill('{nope}')).toThrow(/needs \{nope\}/);
    expect(slugify('Writes, and reads!')).toBe('writes-and-reads');
  });
});

describe('renderMarkdown', () => {
  const resolveLink = (url: string): string | null =>
    url.startsWith('other.md') ? `/docs/other/${url.slice(8)}` : null;

  it('takes the title, ids the headings, resolves links and highlights code', () => {
    const out = renderMarkdown(
      '# Title\n\nSee [the other](other.md#part) and [a file](../x.ts).\n\n## Part one\n\n```ts\nconst a = 1;\n```\n\n<script>bad()</script>\n',
      { resolveLink, tableLabel: 'Table' },
    );
    expect(out.title).toBe('Title');
    expect(out.html).not.toContain('<h1');
    expect(out.html).toContain('<a href="/docs/other/#part">the other</a>');
    expect(out.html).toContain('a file');
    expect(out.html).not.toContain('../x.ts');
    expect(out.html).toContain('<h2 id="part-one">Part one</h2>');
    expect(out.html).toMatch(
      /<pre class="c-code" data-language="ts" tabindex="0"><code><span class="syn-keyword">const<\/span>/,
    );
    expect(out.html).not.toContain('<script');
    expect(out.headings).toEqual([{ depth: 2, id: 'part-one', text: 'Part one' }]);
  });

  it('wraps tables in a focusable scroll region', () => {
    const out = renderMarkdown('# T\n\n| a | b |\n| - | - |\n| 1 | 2 |\n', { resolveLink, tableLabel: 'Table' });
    expect(out.html).toContain('<div class="c-table-scroll" tabindex="0" role="region" aria-label="Table"><table>');
  });

  it('resolves repo links: a listed doc, the OpenAPI file, the repo or text', () => {
    const files = [{ file: 'docs/recipes/a.md', slug: 'a', group: 'tools' as const }];
    const resolve = linkResolver('docs/recipes/b.md', files, { repoUrl: null, openapi: 'docs/openapi.json' });
    expect(resolve('a.md#x')).toBe('/docs/a/#x');
    expect(resolve('../openapi.json')).toBe('/docs/api/');
    expect(resolve('../architecture.md')).toBeNull();
    const withRepo = linkResolver('docs/recipes/b.md', files, { repoUrl: 'https://git.example/r/', openapi: null });
    expect(withRepo('../architecture.md#y')).toBe('https://git.example/r/blob/main/docs/architecture.md#y');
  });
});

describe('readApiReference', () => {
  it('groups operations by tag with their bodies', () => {
    const reference = readApiReference({
      info: { title: 'T', version: '1' },
      paths: {
        '/v1/things/{id}': {
          patch: {
            operationId: 'updateThing',
            tags: ['things'],
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Patch' } } } },
            responses: {
              '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/Thing' } } } },
            },
          },
        },
      },
      components: {
        schemas: {
          Patch: { type: 'object', properties: { name: { type: 'string' } } },
          Thing: {
            type: 'object',
            required: ['id'],
            properties: { id: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } },
          },
        },
      },
    });
    const [tag] = reference.tags;
    expect(tag?.tag).toBe('things');
    const op = tag?.operations[0];
    expect(op?.method).toBe('PATCH');
    expect(op?.parameters[0]).toEqual({ name: 'id', location: 'path', type: 'string', required: true });
    expect(op?.request?.name).toBe('Patch');
    expect(op?.response?.properties).toEqual([
      { name: 'id', type: 'string', required: true },
      { name: 'tags', type: 'string[]', required: false },
    ]);
    expect(typeLabel({ enum: ['up', 'down'] })).toBe('"up" | "down"');
    expect(typeLabel({ anyOf: [{ $ref: '#/components/schemas/A' }, { type: 'null' }] })).toBe('A | null');
  });
});

describe('search', () => {
  const index: SearchEntry[] = [
    {
      url: '/a/',
      title: 'Export your work',
      group: 'Guides',
      headings: ['Save as PDF'],
      text: 'Markdown and JSON files.',
    },
    { url: '/b/', title: 'Keyboard', group: 'Guides', headings: [], text: 'Press Ctrl and export nothing.' },
  ];

  it('needs every word, ranks titles first and excerpts the text', () => {
    expect(search(index, 'export').map((hit) => hit.entry.url)).toEqual(['/a/', '/b/']);
    expect(search(index, 'pdf export').map((hit) => hit.entry.url)).toEqual(['/a/']);
    expect(search(index, 'zebra')).toEqual([]);
    expect(search(index, '   ')).toEqual([]);
    expect(search(index, 'ctrl')[0]?.snippet).toContain('Ctrl');
  });
});

describe('build checks', () => {
  it('check:links finds missing pages, anchors and assets, and counts h1s', () => {
    const dist = mkdtempSync(path.join(tmpdir(), 'site-links-'));
    mkdirSync(path.join(dist, 'docs', 'a'), { recursive: true });
    writeFileSync(
      path.join(dist, 'index.html'),
      '<h1>Home</h1><a href="/docs/a/#here">a</a><a href="/docs/a/#gone">b</a><img src="/x.png"><a href="https://example.com/">e</a>',
    );
    writeFileSync(
      path.join(dist, 'docs', 'a', 'index.html'),
      '<h1 id="here">A</h1><h1>Twice</h1><a href="../../">home</a>',
    );
    const { problems, external } = checkLinks(dist);
    expect(problems.map((problem) => `${problem.page} ${problem.reference}`).sort()).toEqual([
      'docs/a/index.html <h1>',
      'index.html /docs/a/#gone',
      'index.html /x.png',
    ]);
    expect([...external]).toEqual(['https://example.com/']);
  });

  it('budgets measure totals and the largest file', () => {
    const dist = mkdtempSync(path.join(tmpdir(), 'site-budgets-'));
    writeFileSync(path.join(dist, 'a.png'), Buffer.alloc(3000));
    writeFileSync(path.join(dist, 'b.png'), Buffer.alloc(1000));
    const [total, largest] = measureBudgets(dist, [
      { label: 'images', match: /\.png$/, measure: 'raw', over: 'total', kB: 3 },
      { label: 'largest', match: /\.png$/, measure: 'raw', over: 'largest', kB: 3 },
    ]);
    expect(total).toMatchObject({ kB: 4, ok: false, files: 2 });
    expect(largest).toMatchObject({ kB: 3, ok: true });
  });

  it('expands the brand breakpoints in site CSS', () => {
    expect(expandBreakpoints('@media (--medium) {} @media (--expanded) {}', { medium: 600, expanded: 1024 })).toBe(
      '@media (min-width: 600px) {} @media (min-width: 1024px) {}',
    );
  });
});

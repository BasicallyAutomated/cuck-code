/** The offline shell's precache list: what index.html loads, the entry's imports, the workers, the default tab. */
import { describe, expect, it } from 'vitest';
import type { Rolldown } from 'vite';
import { documentUrls, shellFiles } from './index.ts';

const chunk = (fileName: string, fields: { imports?: string[]; css?: string[]; facade?: string; entry?: boolean }) =>
  ({
    type: 'chunk',
    fileName,
    imports: fields.imports ?? [],
    isEntry: fields.entry === true,
    facadeModuleId: fields.facade ?? null,
    viteMetadata: { importedCss: new Set(fields.css ?? []), importedAssets: new Set() },
  }) as unknown as Rolldown.OutputChunk;

const HTML = `<!doctype html><html><head>
<script src="/assets/route-preload-a.js" async></script>
<link rel="stylesheet" href="/assets/layers-b.css" />
<link rel="preload" as="font" type="font/woff2" crossorigin="" href="/assets/font-c.woff2" />
<link rel="icon" href="/brand/icon-32.png" type="image/png" />
<link rel="manifest" href="/manifest.webmanifest" />
<link rel="help" href="https://example.com/elsewhere" />
<script type="module" crossorigin src="/assets/index-d.js"></script>
</head><body></body></html>`;

const bundle = {
  'index.html': { type: 'asset', fileName: 'index.html', source: HTML },
  'assets/index-d.js': chunk('assets/index-d.js', {
    entry: true,
    imports: ['assets/runtime-e.js'],
    css: ['assets/index-f.css'],
  }),
  'assets/runtime-e.js': chunk('assets/runtime-e.js', {}),
  'assets/chat-g.js': chunk('assets/chat-g.js', {
    facade: '/app/src/features/chat/route.tsx',
    imports: ['assets/kit-h.js'],
  }),
  'assets/kit-h.js': chunk('assets/kit-h.js', { css: ['assets/kit-i.css'] }),
  'assets/files-j.js': chunk('assets/files-j.js', { facade: '/app/src/features/files/route.tsx' }),
  'assets/api.worker-k.js': { type: 'asset', fileName: 'assets/api.worker-k.js', source: '' },
} as unknown as Rolldown.OutputBundle;

describe('documentUrls', () => {
  it('lists the same-origin paths a document references, never other origins', () => {
    expect(documentUrls(HTML)).toEqual([
      '/assets/route-preload-a.js',
      '/assets/layers-b.css',
      '/assets/font-c.woff2',
      '/brand/icon-32.png',
      '/manifest.webmanifest',
      '/assets/index-d.js',
    ]);
  });
});

describe('shellFiles', () => {
  it('index.html first, then what it loads, the entry closure, the default tab and the workers; nothing twice', () => {
    const files = shellFiles(bundle, { defaultRoute: '/app/src/features/chat/route.tsx', workers: /\.worker-/ }, '/');
    expect(files[0]).toBe('/index.html');
    expect(files).toEqual(
      expect.arrayContaining([
        '/assets/route-preload-a.js',
        '/assets/font-c.woff2',
        '/manifest.webmanifest',
        '/assets/index-d.js',
        '/assets/runtime-e.js',
        '/assets/index-f.css',
        '/assets/chat-g.js',
        '/assets/kit-h.js',
        '/assets/kit-i.css',
        '/assets/api.worker-k.js',
      ]),
    );
    // Another tab's chunks are cached when they first load, not up front.
    expect(files).not.toContain('/assets/files-j.js');
    expect(new Set(files).size).toBe(files.length);
  });
});

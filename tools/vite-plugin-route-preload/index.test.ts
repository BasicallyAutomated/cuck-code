/** The route preload map and script: which files each route preloads, and what the script adds for a path. */
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import type { Rolldown } from 'vite';
import { preloadMap, preloadScript } from './index.ts';

type Bundle = Rolldown.OutputBundle;

/** A bundle chunk with only the fields the plugin reads. */
function chunk(fileName: string, fields: { imports?: string[]; css?: string[]; facade?: string; entry?: boolean }) {
  return {
    type: 'chunk',
    fileName,
    imports: fields.imports ?? [],
    isEntry: fields.entry === true,
    facadeModuleId: fields.facade ?? null,
    viteMetadata: { importedCss: new Set(fields.css ?? []), importedAssets: new Set() },
  } as unknown as Rolldown.OutputChunk;
}

const bundle = {
  'assets/index.js': chunk('assets/index.js', { entry: true, imports: ['assets/react.js'] }),
  'assets/react.js': chunk('assets/react.js', {}),
  'assets/chat.js': chunk('assets/chat.js', {
    facade: '/app/src/features/chat/route.tsx',
    imports: ['assets/shared.js', 'assets/react.js'],
    css: ['assets/chat.css'],
  }),
  'assets/shared.js': chunk('assets/shared.js', { imports: ['assets/chat.js'], css: ['assets/shared.css'] }),
  'assets/people.js': chunk('assets/people.js', { facade: '/app/src/features/directory/route.tsx' }),
  'assets/logo.svg': { type: 'asset', fileName: 'assets/logo.svg' },
  'assets/api.worker-AbC_1.js': { type: 'asset', fileName: 'assets/api.worker-AbC_1.js' },
} as unknown as Bundle;

const options = {
  routes: [
    { segment: 'chat', module: '/app/src/features/chat/route.tsx' },
    { segment: 'people', module: '/app/src/features/directory/route.tsx' },
    { segment: 'files', module: '/app/src/features/files/route.tsx' },
  ],
  index: 'chat',
  earlyWorkers: { api: /(?:^|\/)api\.worker-[\w-]+\.js$/ },
};

describe('preloadMap', () => {
  it('lists a route chunk, its static imports (cycles too) and their styles, minus what the entry loads', () => {
    const map = preloadMap(bundle, options, '/');
    expect(map.routes['chat']).toEqual({
      js: ['assets/chat.js', 'assets/shared.js'],
      css: ['assets/chat.css', 'assets/shared.css'],
    });
    expect(map.routes['people']).toEqual({ js: ['assets/people.js'], css: [] });
    // No chunk for the module (a disabled or folded route): nothing to preload.
    expect(map.routes['files']).toBeUndefined();
    expect(map.index).toBe('chat');
  });

  it('finds each early worker’s file, and refuses a worker it cannot find (a renamed worker would start late)', () => {
    expect(preloadMap(bundle, options, '/').workers).toEqual({ api: 'assets/api.worker-AbC_1.js' });
    expect(() => preloadMap(bundle, { ...options, earlyWorkers: { markdown: /markdown\.worker-/ } }, '/')).toThrow(
      /no bundle file matches the markdown worker/,
    );
  });
});

/** A stand-in Worker: records how it was created and lets a test fire its `error`. */
class FakeWorker {
  static created: FakeWorker[] = [];
  readonly listeners: (() => void)[] = [];
  readonly url: string;
  readonly options: { readonly type: string; readonly name: string };
  constructor(url: string, options: { readonly type: string; readonly name: string }) {
    this.url = url;
    this.options = options;
    FakeWorker.created.push(this);
  }
  addEventListener(type: string, listener: () => void): void {
    if (type === 'error') this.listeners.push(listener);
  }
}

type EarlyWorkers = Readonly<Record<string, { readonly worker: FakeWorker; readonly failed: boolean }>>;

/** Runs the script against a fake document at `pathname`; returns the links it added and the window. */
function runScript(pathname: string) {
  const links: { rel: string; as: string; href: string; crossOrigin: string }[] = [];
  const document = {
    createElement: () => ({ rel: '', as: '', href: '', crossOrigin: null as string | null }),
    head: { append: (link: (typeof links)[number]) => links.push(link) },
  };
  const window: { __earlyWorkers?: EarlyWorkers } = {};
  FakeWorker.created = [];
  runInNewContext(preloadScript(preloadMap(bundle, options, '/')), {
    document,
    location: { pathname },
    window,
    Worker: FakeWorker,
  });
  return { links, window };
}

const run = (pathname: string) => runScript(pathname).links;

describe('preloadScript', () => {
  it('preloads the current route: modulepreload for scripts, preload as style, CORS like Vite’s helper', () => {
    expect(run('/chat/conversation-1')).toEqual([
      { rel: 'modulepreload', as: 'script', crossOrigin: '', href: '/assets/chat.js' },
      { rel: 'modulepreload', as: 'script', crossOrigin: '', href: '/assets/shared.js' },
      { rel: 'preload', as: 'style', crossOrigin: '', href: '/assets/chat.css' },
      { rel: 'preload', as: 'style', crossOrigin: '', href: '/assets/shared.css' },
    ]);
    expect(run('/people').map((link) => link.href)).toEqual(['/assets/people.js']);
  });

  it('preloads the index route for `/` and nothing for an unknown path', () => {
    expect(run('/').map((link) => link.href)).toEqual(run('/chat').map((link) => link.href));
    expect(run('/no-such-page')).toEqual([]);
    expect(run('/sign-in')).toEqual([]);
  });

  it('spawns the early workers on every path, as the app would, and marks one whose script failed', () => {
    for (const pathname of ['/chat', '/no-such-page', '/sign-in']) {
      const { window } = runScript(pathname);
      expect(FakeWorker.created.map(({ url, options: init }) => ({ url, init }))).toEqual([
        { url: '/assets/api.worker-AbC_1.js', init: { type: 'module', name: 'api' } },
      ]);
      expect(window.__earlyWorkers?.['api']).toEqual({ worker: FakeWorker.created[0], failed: false });
    }
    const { window } = runScript('/chat');
    for (const listener of FakeWorker.created[0]?.listeners ?? []) listener();
    expect(window.__earlyWorkers?.['api']?.failed).toBe(true);
  });
});

describe('first visits', () => {
  const withBanner = {
    ...options,
    firstVisit: [{ storageKey: 'app.v1.consent', module: '/app/src/features/directory/route.tsx' }],
  };
  const hrefs = (stored: string | null): string[] => {
    const links: { href: string }[] = [];
    runInNewContext(preloadScript(preloadMap(bundle, withBanner, '/')), {
      document: {
        createElement: () => ({ rel: '', as: '', href: '', crossOrigin: null }),
        head: { append: (link: { href: string }) => links.push(link) },
      },
      location: { pathname: '/chat' },
      window: {},
      Worker: FakeWorker,
      localStorage: { getItem: () => stored },
    });
    return links.map((link) => link.href);
  };

  it('preloads a first visit’s module ahead of the route while its storage key is unset, and not after', () => {
    const route = ['/assets/chat.js', '/assets/shared.js', '/assets/chat.css', '/assets/shared.css'];
    expect(hrefs(null)).toEqual(['/assets/people.js', ...route]);
    expect(hrefs('{"v":1}')).toEqual(route);
  });
});

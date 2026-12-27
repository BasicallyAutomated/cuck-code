/**
 * The storage shim (server/features/previews/shim.ts) RUN in a jsdom page, as a preview serves it: localStorage starts
 * from the viewer's saves and a change is sent back to the page's own capability path, also when a host serves the
 * page under a prefix (AutoHUB's preview door, hub API 2.10). Negative control: the shim's base variable named like
 * its own Storage factory (`S`, the first draft of the prefix change) breaks every page it is injected into.
 */
import { describe, expect, it } from 'vitest';
import { shimScript } from '../../../server/features/previews/shim.ts';

type PageWindow = Window & typeof globalThis & { eval(code: string): unknown };
interface JsdomModule {
  readonly JSDOM: new (html: string, options: { url: string; runScripts: 'outside-only' }) => { window: PageWindow };
}
const JSDOM_MODULE = 'jsdom';
const { JSDOM } = (await import(/* @vite-ignore */ JSDOM_MODULE)) as JsdomModule;

const BASE = '/pf/0b9e6f3a-4c1d-4e8a-9f2b-7d5c3a1e9b04/c/token/';

function run(prefix: string, mutate: (script: string) => string = (script) => script) {
  const { window } = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: `https://hub.test${prefix}${BASE}docs/a.html`,
    runScripts: 'outside-only',
  });
  const sent: { url: string; method: string | undefined; body: unknown }[] = [];
  Object.defineProperty(window, 'fetch', {
    value: (url: string, init?: RequestInit) => {
      sent.push({ url, method: init?.method, body: init?.body });
      return Promise.resolve(new window.Response(null, { status: 204 }));
    },
    configurable: true,
  });
  window.eval(
    mutate(
      shimScript(BASE, { theme: 'dark' })
        .replace(/^<script>/, '')
        .replace(/<\/script>$/, ''),
    ),
  );
  return { window, sent };
}

describe('the storage shim in a page', () => {
  for (const prefix of ['', '/api/plugins/cuck/ui/preview/ci_x~door']) {
    it(`reads the saves and sends a change to the page’s own capability path (prefix ${prefix || 'none'})`, async () => {
      const { window, sent } = run(prefix);
      expect(window.localStorage.getItem('theme')).toBe('dark');
      window.localStorage.setItem('score', '7');
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(sent).toHaveLength(1);
      expect(sent[0]?.url).toBe(`${prefix}${BASE}__cc/storage`);
      expect(sent[0]?.method).toBe('PUT');
      expect(JSON.parse(String(sent[0]?.body))).toEqual({ theme: 'dark', score: '7' });
    });
  }

  it('negative control: a base variable named like the shim’s own function throws in the page', () => {
    const clash = (script: string) => script.replace(/\bP0\b/g, 'S');
    expect(() => run('', clash)).toThrow(/not a function/);
  });
});

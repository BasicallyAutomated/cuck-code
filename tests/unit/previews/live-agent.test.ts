/**
 * The in-app files preview's page helper (server/features/previews/live-agent.ts), run in its own jsdom window framed by
 * a fake parent: what it tells the parent, and what it does with the parent's messages (2026-11-26).
 */
import { describe, expect, it } from 'vitest';
import { liveAgentScript } from '../../../server/features/previews/live-agent.ts';

/** jsdom ships no types; the one constructor this test uses, typed here. */
type PageWindow = Window & typeof globalThis & { eval(code: string): unknown };
interface Dom {
  readonly window: PageWindow;
}
interface JsdomModule {
  readonly JSDOM: new (html: string, options: { url: string; runScripts: 'outside-only' }) => Dom;
}
const JSDOM_MODULE = 'jsdom';
const { JSDOM } = (await import(/* @vite-ignore */ JSDOM_MODULE)) as JsdomModule;

describe('the helper in each page', () => {
  const BASE = '/pf/0b9e6f3a-4c1d-4e8a-9f2b-7d5c3a1e9b04/c/token/';

  /**
   * A page at `prefix + BASE + file`, framed by a fake parent that records what the page posts. `prefix` is where a
   * host serves the capability path under (AutoHUB's preview door); `mutate` changes the script first (a mutant).
   */
  function framedPage(
    file: string,
    body: string,
    prefix = '',
    mutate: (script: string) => string = (script) => script,
  ) {
    const dom = new JSDOM(
      `<!doctype html><html><head><link rel="stylesheet" href="site.css"></head><body>${body}</body></html>`,
      {
        url: `http://preview.test${prefix}${BASE}${file}`,
        runScripts: 'outside-only',
      },
    );
    const posted: Record<string, unknown>[] = [];
    const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
    Object.defineProperty(dom.window, 'parent', { value: parent, configurable: true });
    const script = mutate(
      liveAgentScript(BASE)
        .replace(/^<script>/, '')
        .replace(/<\/script>$/, ''),
    );
    dom.window.eval(script);
    const fromParent = (data: unknown) => {
      dom.window.dispatchEvent(
        new dom.window.MessageEvent('message', { data, source: parent as unknown as MessageEventSource }),
      );
    };
    return { dom, posted, parent, fromParent };
  }

  it('cannot be broken out of by the capability path', () => {
    expect(liveAgentScript('/pf/x/c/</script><script>alert(1)//')).not.toContain('</script><script>alert(1)');
  });

  it('says where it is, and references an element picked in pick mode', () => {
    const { dom, posted, fromParent } = framedPage(
      'docs/a.html',
      '<main><h1 class="title big">Hello there</h1></main>',
    );
    dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded', { bubbles: true }));
    expect(posted[0]).toMatchObject({ source: 'cuck-preview', type: 'location', path: 'docs/a.html' });
    fromParent({ target: 'cuck-preview', type: 'pick', on: true });
    const h1 = dom.window.document.querySelector('h1');
    h1?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    const reference = posted.find((message) => message['type'] === 'reference')?.['reference'] as Record<
      string,
      unknown
    >;
    expect(reference).toMatchObject({ page: 'docs/a.html', tag: 'h1', text: 'Hello there' });
    expect(dom.window.document.querySelectorAll(String(reference['selector']))).toHaveLength(1);
    expect(posted.at(-1)).toMatchObject({ type: 'pick', on: false });
  });

  it('offers "Reference in chat" on a right-click, and posts nothing until it is chosen', () => {
    const { dom, posted } = framedPage('index.html', '<button id="go">Go</button>');
    const button = dom.window.document.getElementById('go');
    button?.dispatchEvent(
      new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );
    expect(posted.some((message) => message['type'] === 'reference')).toBe(false);
    expect(dom.window.document.querySelector('[data-cuck-preview]')).not.toBeNull();
  });

  it('swaps a changed stylesheet in place instead of reloading, and ignores a message from anyone but its parent', () => {
    const { dom, fromParent } = framedPage('index.html', '<p>x</p>');
    const before = dom.window.document.querySelector('link[rel="stylesheet"]')?.getAttribute('href');
    // Negative control: the same message from another window changes nothing.
    dom.window.dispatchEvent(
      new dom.window.MessageEvent('message', {
        data: { target: 'cuck-preview', type: 'changed', paths: ['site.css'] },
        source: dom.window,
      }),
    );
    expect(dom.window.document.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(1);
    fromParent({ target: 'cuck-preview', type: 'changed', paths: ['site.css'] });
    const links = [...dom.window.document.querySelectorAll('link[rel="stylesheet"]')].map(
      (link) => link.getAttribute('href') ?? '',
    );
    expect(links).toHaveLength(2);
    expect(links[0]).toBe(before);
    expect(links[1]).toMatch(/site\.css\?cuck=\d+$/);
  });

  it('applies a stylesheet’s unsaved text over the file, and drops it when the saved file is swapped in', () => {
    const { dom, fromParent } = framedPage('index.html', '<p>x</p>');
    fromParent({ target: 'cuck-preview', type: 'css', path: 'site.css', text: 'p{background:url(img/a.png)}' });
    const style = dom.window.document.querySelector('style[data-cuck-path="site.css"]');
    expect(style?.textContent).toBe(`p{background:url(http://preview.test${BASE}img/a.png)}`);
    expect(dom.window.document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')?.disabled).toBe(true);
    fromParent({ target: 'cuck-preview', type: 'changed', paths: ['site.css'] });
    expect(dom.window.document.querySelector('style[data-cuck-path="site.css"]')).toBeNull();
  });

  describe('under a host’s prefix (AutoHUB serves the page at /api/plugins/cuck/ui/preview/<door>/pf/…, hub API 2.10)', () => {
    const PREFIX = '/api/plugins/cuck/ui/preview/0123456789~door';

    it('says the same page path, and swaps the same stylesheet', () => {
      const { dom, posted, fromParent } = framedPage('docs/a.html', '<p>x</p>', PREFIX);
      dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded', { bubbles: true }));
      expect(posted[0]).toMatchObject({ type: 'location', path: 'docs/a.html' });
      fromParent({ target: 'cuck-preview', type: 'changed', paths: ['docs/site.css'] });
      const links = [...dom.window.document.querySelectorAll('link[rel="stylesheet"]')].map(
        (link) => link.getAttribute('href') ?? '',
      );
      expect(links).toHaveLength(2);
      expect(links[1]).toContain(`${PREFIX}${BASE}docs/site.css?cuck=`);
    });

    it('negative control: a script that takes the base as given reads the prefixed page wrong', () => {
      const mutant = (script: string) => script.replace(/var B=P1<0\?P0:[^;]+;/, 'var B=P0;');
      const { dom, posted } = framedPage('docs/a.html', '<p>x</p>', PREFIX, mutant);
      dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded', { bubbles: true }));
      expect(posted[0]?.['path']).not.toBe('docs/a.html');
    });
  });
});

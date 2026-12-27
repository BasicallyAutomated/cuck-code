/**
 * Test helper: a fresh jsdom window per test, typed with just the DOM surface the brand tests touch.
 * The node tsconfig has no DOM lib and jsdom ships no typings, so the module is loaded through a
 * computed specifier and described by the minimal interfaces below.
 */
export interface TestElement {
  readonly tagName: string;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  hasAttribute(name: string): boolean;
  removeAttribute(name: string): void;
  readonly textContent: string | null;
}

export interface TestDocument {
  readonly documentElement: TestElement;
  getElementById(id: string): TestElement | null;
  querySelectorAll(selector: string): ArrayLike<TestElement>;
}

export interface TestWindow {
  readonly document: TestDocument;
  readonly localStorage: { setItem(key: string, value: string): void };
  matchMedia: (query: string) => { readonly matches: boolean; readonly media: string };
  eval(code: string): unknown;
  close(): void;
}

interface JsdomModule {
  readonly JSDOM: new (html: string, options: Readonly<Record<string, unknown>>) => { readonly window: TestWindow };
}

const JSDOM_SPECIFIER = 'jsdom';

/** A window for `html` that only runs code we explicitly `eval` (no <script> loading). */
export async function createWindow(html: string, url = 'http://localhost/'): Promise<TestWindow> {
  const { JSDOM } = (await import(JSDOM_SPECIFIER)) as JsdomModule;
  return new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true }).window;
}

/**
 * Parses `source` as an XML document (jsdom's strict XML parser throws on the first well-formedness error)
 * and returns its root element name and error count.
 */
export async function xmlErrors(source: string, type = 'image/svg+xml'): Promise<{ root: string; errors: number }> {
  const { JSDOM } = (await import(JSDOM_SPECIFIER)) as JsdomModule;
  try {
    const { window } = new JSDOM(source, { contentType: type });
    const root = window.document.documentElement.tagName;
    window.close();
    return { root, errors: 0 };
  } catch {
    return { root: '', errors: 1 };
  }
}

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { ADOPTED_STYLE_HELPER, CSP_REWRITES, cspStylesPlugin, rewriteForCsp } from './index.ts';

const require = createRequire(import.meta.url);

/** style-mod's ESM source, as CodeMirror resolves it (pnpm's strict layout: through @codemirror/view). */
function styleModSource(): { readonly id: string; readonly code: string } {
  const main = require.resolve('style-mod', { paths: [path.resolve('node_modules/@codemirror/view')] });
  const id = path.resolve(path.dirname(main), '../src/style-mod.js').replaceAll('\\', '/');
  return { id, code: readFileSync(id, 'utf8') };
}

function xtermFile(file: string): { readonly id: string; readonly code: string } {
  const id = path.resolve('node_modules/@xterm/xterm', file);
  return { id: `/x/node_modules/.pnpm/@xterm+xterm/node_modules/@xterm/xterm/${file}`, code: readFileSync(id, 'utf8') };
}

describe('rewriteForCsp — the installed packages', () => {
  it('moves style-mod onto a constructed sheet for documents too', () => {
    const { id, code } = styleModSource();
    const out = rewriteForCsp(code, id);
    expect(out).toBeDefined();
    expect(out).toContain('if (root.adoptedStyleSheets && win.CSSStyleSheet)');
    expect(out).not.toContain('!root.head && root.adoptedStyleSheets');
    expect(out?.split('\n')).toHaveLength(code.split('\n').length);
  });

  it.each(['lib/xterm.mjs', 'lib/xterm.js'])('replaces the three <style> elements of xterm (%s)', (file) => {
    const { id, code } = xtermFile(file);
    const out = rewriteForCsp(code, id) ?? '';
    expect(out.match(/=__cspAdoptedStyle\(/g)).toHaveLength(3);
    expect(out).not.toMatch(/createElement\("style"\),[\w$.]+\.appendChild/);
    expect(out.endsWith(ADOPTED_STYLE_HELPER)).toBe(true);
    // No line moved: the helper is appended, so the bundle's source map stays line-exact.
    expect(out.split('\n').slice(0, code.split('\n').length - 1)).toHaveLength(code.split('\n').length - 1);
    expect(out.startsWith(code.slice(0, 200))).toBe(true);
  });

  it('leaves other modules alone', () => {
    expect(rewriteForCsp('export const a = 1;', '/x/node_modules/react/index.js')).toBeUndefined();
  });
});

describe('rewriteForCsp — a package that changed', () => {
  it('fails naming the package when a rewrite no longer matches', () => {
    expect(() => rewriteForCsp('export class StyleModule {}', '/a/node_modules/style-mod/src/style-mod.js')).toThrow(
      /style-mod: expected 1 runtime <style> site\(s\), found 0/,
    );
    expect(() => rewriteForCsp('const a = 1;', '/a/node_modules/@xterm/xterm/lib/xterm.mjs')).toThrow(/@xterm\/xterm/);
  });

  it('knows each package it rewrites', () => {
    expect(CSP_REWRITES.map((rewrite) => rewrite.pkg)).toEqual(['style-mod', '@xterm/xterm']);
  });
});

describe('the adopted-style helper', () => {
  /** Runs the helper against a fake root with constructed sheets. */
  function load(): {
    readonly helper: (parent: unknown) => { textContent: string; remove: () => void };
    readonly root: { adoptedStyleSheets: unknown[] };
    readonly sheets: { css: string }[];
  } {
    const sheets: { css: string }[] = [];
    class FakeSheet {
      css = '';
      constructor() {
        sheets.push(this);
      }
      replaceSync(css: string): void {
        this.css = css;
      }
    }
    const root = { adoptedStyleSheets: [] as unknown[] };
    const doc = { defaultView: { CSSStyleSheet: FakeSheet }, createElement: () => ({}) };
    const parent = { ownerDocument: doc, getRootNode: () => root };
    // The exact helper text the plugin injects, run in a fresh context (as the bundle would run it).
    const factory = runInNewContext(`${ADOPTED_STYLE_HELPER}; __cspAdoptedStyle;`) as (parent: unknown) => {
      textContent: string;
      remove: () => void;
    };
    return { helper: () => factory(parent), root, sheets };
  }

  it('adopts a sheet, writes rules through it and removes it again', () => {
    const { helper, root, sheets } = load();
    const style = helper(null);
    expect(root.adoptedStyleSheets).toHaveLength(1);
    style.textContent = '.a { color: red; }';
    expect(sheets[0]?.css).toBe('.a { color: red; }');
    expect(style.textContent).toBe('.a { color: red; }');
    style.remove();
    expect(root.adoptedStyleSheets).toHaveLength(0);
  });
});

describe('cspStylesPlugin', () => {
  it('transforms only the two packages', () => {
    const plugin = cspStylesPlugin();
    const transform = plugin.transform as { filter: { id: RegExp } };
    expect(
      transform.filter.id.test('/n/node_modules/.pnpm/style-mod@4.1.4/node_modules/style-mod/src/style-mod.js'),
    ).toBe(true);
    expect(transform.filter.id.test('/n/node_modules/@xterm/xterm/lib/xterm.mjs')).toBe(true);
    expect(transform.filter.id.test('/n/node_modules/@xterm/addon-fit/lib/addon-fit.mjs')).toBe(false);
  });
});

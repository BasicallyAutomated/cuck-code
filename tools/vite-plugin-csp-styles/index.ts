/**
 * CSP-safe runtime styles — lets the code editor (CodeMirror 6) and the terminal (xterm.js) style themselves under
 * the app's Content-Security-Policy, `style-src 'self'` (config/csp.ts): no `'unsafe-inline'`, and no nonce (the web
 * build is static files with fixed headers, so there is no per-response nonce to give them).
 *
 * Both libraries write CSS at run time into `<style>` elements, which that policy blocks (Chromium reports a
 * `style-src-elem` violation even for an empty one, and the element gets no sheet):
 *  - style-mod (CodeMirror's `StyleModule`, every editor theme and base style) mounts its rules into a `<style>` in
 *    `<head>` for a Document, and into a constructed stylesheet (`adoptedStyleSheets`) only for a ShadowRoot;
 *  - @xterm/xterm creates three `<style>` elements (the viewport's scrollbar colours, the DOM renderer's theme and
 *    its row metrics) and fills them through `textContent`.
 * Constructed stylesheets are CSSOM, which CSP does not govern (like a `style` property set from script), so this
 * plugin moves both onto them, at build time and in the dev server's dependency optimizer alike:
 *  - style-mod: a Document takes the constructed-sheet path a ShadowRoot already takes (one condition);
 *  - xterm: each `<style>` it would append becomes an `AdoptedStyle`: the two members xterm uses (a `textContent`
 *    setter, `remove()`) over a constructed sheet adopted by the element's root (falling back to a real `<style>`
 *    where the engine has no constructed sheets: jsdom).
 * One consequence: adopted sheets cascade after the page's stylesheets, so the libraries' own rules win ties with
 * library CSS modules. Theme the editor through its theme extension (packages/ui/src/Code/CodeEditor), never by overriding
 * `.cm-*` classes from a module.
 *
 * Every rewrite must match the count it expects; a library update that moves the code fails the build naming the
 * package, so the change is re-checked (and the e2e CSP spec, tests/e2e/gallery/code-csp.spec.ts, proves the result).
 */
import type { Plugin } from 'vite';

export interface CspRewrite {
  /** The package, for the error message. */
  readonly pkg: string;
  /** Module ids this rewrite applies to (pnpm's layout: …/node_modules/<pkg>/<file>). */
  readonly id: RegExp;
  readonly apply: (code: string) => { readonly code: string; readonly count: number };
  /** Matches expected in one module. */
  readonly expected: number;
}

/** style-mod's ESM source: `if (!root.head && root.adoptedStyleSheets && win.CSSStyleSheet)`. */
const STYLE_MOD_CONDITION = /if \(!root\.head && root\.adoptedStyleSheets && win\.CSSStyleSheet\)/g;

/** xterm's minified `this._x=doc.createElement("style"),parent.appendChild(this._x)` (the names vary by build). */
const XTERM_STYLE_ELEMENT =
  /this\.(_[A-Za-z0-9_$]+)=[A-Za-z0-9_$.]+\.createElement\("style"\),([A-Za-z0-9_$.]+)\.appendChild\(this\.\1\)/g;

/** The helper xterm's rewritten statements call (self-contained: it is appended to xterm's module). */
export const ADOPTED_STYLE_HELPER = `function __cspAdoptedStyle(parent) {
  var doc = parent.ownerDocument;
  var win = doc.defaultView;
  var root = parent.getRootNode();
  if (!root.adoptedStyleSheets) root = doc;
  if (!root.adoptedStyleSheets || !win || !win.CSSStyleSheet || !win.CSSStyleSheet.prototype.replaceSync) {
    var element = doc.createElement("style");
    parent.appendChild(element);
    return element;
  }
  var sheet = new win.CSSStyleSheet();
  var css = "";
  root.adoptedStyleSheets = Array.prototype.concat.call([], Array.prototype.slice.call(root.adoptedStyleSheets), [sheet]);
  return {
    get textContent() { return css; },
    set textContent(value) { css = value; sheet.replaceSync(value); },
    remove: function () {
      root.adoptedStyleSheets = Array.prototype.filter.call(root.adoptedStyleSheets, function (other) { return other !== sheet; });
    }
  };
}
`;

function replaceAll(code: string, pattern: RegExp, replacement: string): { code: string; count: number } {
  let count = 0;
  const out = code.replace(pattern, (...args: unknown[]) => {
    count += 1;
    const groups = args.slice(1, -2) as string[];
    return replacement.replace(/\$(\d)/g, (_match, index: string) => groups[Number(index) - 1] ?? '');
  });
  return { code: out, count };
}

export const CSP_REWRITES: readonly CspRewrite[] = [
  {
    pkg: 'style-mod',
    id: /\/node_modules\/style-mod\/src\/style-mod\.js$/,
    expected: 1,
    apply: (code) => replaceAll(code, STYLE_MOD_CONDITION, 'if (root.adoptedStyleSheets && win.CSSStyleSheet)'),
  },
  {
    pkg: '@xterm/xterm',
    id: /\/node_modules\/@xterm\/xterm\/lib\/xterm\.m?js$/,
    expected: 3,
    apply: (code) => {
      const result = replaceAll(code, XTERM_STYLE_ELEMENT, 'this.$1=__cspAdoptedStyle($2)');
      // Appended (a hoisted declaration), so no line of the module moves: its source map stays line-exact.
      return result.count === 0 ? result : { code: `${result.code}\n${ADOPTED_STYLE_HELPER}`, count: result.count };
    },
  },
];

/** Applies the rewrite for `id` (none: undefined). Throws when a rewrite no longer matches what it expects. */
export function rewriteForCsp(
  code: string,
  id: string,
  rewrites: readonly CspRewrite[] = CSP_REWRITES,
): string | undefined {
  const path = id.split('?')[0]?.replaceAll('\\', '/') ?? id;
  const rewrite = rewrites.find((candidate) => candidate.id.test(path));
  if (rewrite === undefined) return undefined;
  const result = rewrite.apply(code);
  if (result.count !== rewrite.expected) {
    throw new Error(
      `[csp-styles] ${rewrite.pkg}: expected ${String(rewrite.expected)} runtime <style> site(s), found ${String(result.count)} ` +
        `in ${path}. The package changed how it injects styles: update tools/vite-plugin-csp-styles for it, then run ` +
        'tests/e2e/gallery/code-csp.spec.ts.',
    );
  }
  return result.code;
}

/**
 * The plugin: in `plugins` (the build, and dev modules Vite does not pre-bundle) and in
 * `optimizeDeps.rolldownOptions.plugins` (the dev server's and Vitest's pre-bundled dependencies).
 */
export function cspStylesPlugin(): Plugin {
  return {
    name: 'app:csp-styles',
    transform: {
      filter: { id: /\/node_modules\/(?:style-mod|@xterm\/xterm)\// },
      handler(code, id) {
        const rewritten = rewriteForCsp(code, id);
        return rewritten === undefined ? null : { code: rewritten, map: null };
      },
    },
  };
}

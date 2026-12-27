/**
 * Fixture app for worker-bundle.test.ts, kept as source text and written to a temporary root at test
 * time: as loose files it would be browser JS that neither the Node tsconfig nor the type-aware lint
 * setup can (or should) check.
 *
 * It uses the app's exact worker pattern — `new Worker(new URL('./x.worker.js', import.meta.url),
 * { type: 'module' })` on the main thread — with:
 *  - echo.worker:   static imports of a local shared module AND the real src/ RPC server and src/lib/hash
 *                   (TypeScript, pulled from outside the fixture root, like app workers pull src/ modules);
 *  - second.worker: shares a module with echo.worker and the entry (a shared chunk under code splitting);
 *  - lazy.worker:   a worker-side dynamic import() (lint-banned in app code) — shows whether the worker
 *                   format inlines it or leaves a runtime chunk fetch (the packaged-WebView2 hang class).
 */
import path from 'node:path';

export const SHARED_MARKER = 'fixture-shared-module-marker';
export const LAZY_MARKER = 'fixture-lazy-dependency-marker';

/** Relative file path → contents. `srcRoot` is the repo's src/ directory (absolute). */
export function fixtureApp(srcRoot: string): Readonly<Record<string, string>> {
  const fromSrc = (relative: string): string =>
    JSON.stringify(path.resolve(srcRoot, relative).split(path.sep).join('/'));
  return {
    'index.html': [
      '<!doctype html>',
      '<html>',
      '  <head><meta charset="utf-8" /></head>',
      '  <body><script type="module" src="./main.js"></script></body>',
      '</html>',
      '',
    ].join('\n'),

    'shared.js': [
      `export const SHARED_MARKER = '${SHARED_MARKER}';`,
      'export function describeShared() {',
      '  return `${SHARED_MARKER}:${String(Date.now() > 0)}`;',
      '}',
      '',
    ].join('\n'),

    'lazy-dep.js': `export const LAZY_MARKER = '${LAZY_MARKER}';\n`,

    'main.js': [
      "import { describeShared } from './shared.js';",
      'export const workers = [',
      "  new Worker(new URL('./echo.worker.js', import.meta.url), { type: 'module' }),",
      "  new Worker(new URL('./second.worker.js', import.meta.url), { type: 'module' }),",
      "  new Worker(new URL('./lazy.worker.js', import.meta.url), { type: 'module' }),",
      '];',
      'export const shared = describeShared();',
      '',
    ].join('\n'),

    'echo.worker.js': [
      `import { hashString } from ${fromSrc('lib/hash.ts')};`,
      `import { createRpcServer } from ${fromSrc('workers/rpc/server.ts')};`,
      "import { describeShared } from './shared.js';",
      'createRpcServer(self, {',
      "  name: 'bundle-fixture',",
      "  onInit: () => ({ shared: describeShared(), hash: hashString('x') }),",
      '  handlers: { echo: (params) => params },',
      '});',
      '',
    ].join('\n'),

    'second.worker.js': [
      "import { describeShared } from './shared.js';",
      'self.postMessage(describeShared());',
      '',
    ].join('\n'),

    'lazy.worker.js': [
      "self.addEventListener('message', () => {",
      "  void import('./lazy-dep.js').then((module) => {",
      '    self.postMessage(module.LAZY_MARKER);',
      '  });',
      '});',
      '',
    ].join('\n'),
  };
}

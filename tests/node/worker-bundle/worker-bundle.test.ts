/**
 * SPIKE (Phase 1) → regression test: in the desktop build (mode `tauri`) every worker ships as ONE self-contained
 * file; the web build's workers are ES modules whose `import()` becomes a `worker-chunk-*` file (api.worker's
 * feature fragments load on demand, src/api/worker/fragments.ts).
 *
 * Why it matters: packaged WebView2 can silently hang requests that originate inside a worker
 * (WebView2Feedback#4926 / tauri#15755), so a desktop worker must never fetch a chunk at runtime.
 *
 * The fixture app (./fixture.ts, written to a temporary root) uses the app's exact pattern —
 * `new Worker(new URL('./x.worker.js', import.meta.url), { type: 'module' })` — with workers that
 * statically import a local shared module and the real src/ RPC server (TypeScript), plus one worker with
 * a dynamic import(). It is built with the repo's own vite.config.ts `worker`, `build`, `define` and
 * `resolve` settings (plugins are left out: in a build, main-config plugins never apply to worker bundles
 * — only `worker.plugins` does, and the repo sets none) into a temporary outDir.
 *
 * Proof of self-containment is behavioural: each worker file is compiled as a CLASSIC script (any
 * static import/export is a SyntaxError there) and run in a bare vm context with a fake `self`; the RPC
 * worker must complete a handshake and a call, and the dynamic-import worker must resolve its import
 * with nothing to fetch.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build, type InlineConfig, type UserConfig } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import repoViteConfig from '../../../vite.config.ts';
import { LAZY_MARKER, SHARED_MARKER, fixtureApp } from './fixture.ts';

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src');
const BUILD_TIMEOUT_MS = 120_000;

interface BuiltApp {
  /** Temporary directory holding the fixture sources (root) and the build output (root/dist). */
  readonly tempDir: string;
  /** assets/*.js file name → contents */
  readonly js: ReadonlyMap<string, string>;
}

/** The repo's config for a build mode: `tauri` (the desktop app, single-file workers) unless asked for `web`. */
function repoConfig(mode: 'tauri' | 'web' = 'tauri'): UserConfig {
  return repoViteConfig({ command: 'build', mode, isSsrBuild: false, isPreview: false });
}

async function buildFixture(worker: UserConfig['worker']): Promise<BuiltApp> {
  const repo = repoConfig();
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'worker-bundle-'));
  const root = path.join(tempDir, 'app');
  const outDir = path.join(tempDir, 'dist');
  await mkdir(root);
  for (const [file, contents] of Object.entries(fixtureApp(srcRoot))) await writeFile(path.join(root, file), contents);
  const config: InlineConfig = {
    configFile: false,
    root,
    mode: 'web',
    logLevel: 'silent',
    ...(repo.define ? { define: repo.define } : {}),
    ...(repo.resolve ? { resolve: repo.resolve } : {}),
    ...(worker ? { worker } : {}),
    build: { ...repo.build, outDir, emptyOutDir: true },
  };
  await build(config);
  const assets = path.join(outDir, 'assets');
  const js = new Map<string, string>();
  for (const name of await readdir(assets)) {
    if (name.endsWith('.js')) js.set(name, await readFile(path.join(assets, name), 'utf8'));
  }
  return { tempDir, js };
}

const workerFiles = (app: BuiltApp): string[] => [...app.js.keys()].filter((name) => name.includes('.worker-')).sort();
const otherFiles = (app: BuiltApp): string[] => [...app.js.keys()].filter((name) => !name.includes('.worker-'));
const fileFor = (app: BuiltApp, prefix: string): string => {
  const name = workerFiles(app).find((file) => file.startsWith(`${prefix}.worker-`));
  if (name === undefined) throw new Error(`no ${prefix} worker in ${[...app.js.keys()].join(', ')}`);
  return app.js.get(name) ?? '';
};

interface FakeScope {
  readonly posted: unknown[];
  dispatch(data: unknown): void;
}

/** Runs a worker file as a classic script against a fake worker global; returns its scope. */
function runAsClassicWorker(code: string, filename: string): FakeScope {
  const listeners = new Set<(event: { data: unknown; ports: readonly unknown[] }) => void>();
  const posted: unknown[] = [];
  const self = {
    postMessage: (data: unknown) => posted.push(data),
    addEventListener: (type: string, listener: (event: { data: unknown; ports: readonly unknown[] }) => void) => {
      if (type === 'message') listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: (event: { data: unknown; ports: readonly unknown[] }) => void) => {
      listeners.delete(listener);
    },
  };
  // Only what a worker global offers; notably no module loader and no importScripts.
  const context = vm.createContext({
    self,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    performance,
    AbortController,
    console,
  });
  // A classic Script rejects any static import/export with a SyntaxError.
  new vm.Script(code, { filename }).runInContext(context);
  return {
    posted,
    dispatch: (data) => {
      for (const listener of [...listeners]) listener({ data, ports: [] });
    },
  };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));

describe('worker bundling with the repo vite.config.ts', () => {
  let app: BuiltApp;

  beforeAll(async () => {
    app = await buildFixture(repoConfig().worker);
  }, BUILD_TIMEOUT_MS);

  afterAll(async () => {
    await rm(app.tempDir, { recursive: true, force: true });
  });

  it('uses the iife worker format for the desktop app, ES modules on the web', () => {
    expect(repoConfig().worker?.format).toBe('iife');
    expect(repoConfig('web').worker?.format).toBe('es');
  });

  it('emits exactly one file per worker and no shared or lazy chunks', () => {
    expect(workerFiles(app).map((name) => name.replace(/-[\w-]+\.js$/, ''))).toEqual([
      'echo.worker',
      'lazy.worker',
      'second.worker',
    ]);
    // Only the main entry besides the workers: shared.js and lazy-dep.js were inlined, not chunked.
    expect(otherFiles(app)).toHaveLength(1);
    expect(otherFiles(app)[0]).toMatch(/^index-[\w-]+\.js$/);
  });

  it('inlines shared modules (local and src/ TypeScript) into every worker that uses them', () => {
    expect(fileFor(app, 'echo')).toContain(SHARED_MARKER);
    expect(fileFor(app, 'echo')).toContain('dropped duplicate hello');
    expect(fileFor(app, 'second')).toContain(SHARED_MARKER);
    expect(fileFor(app, 'lazy')).toContain(LAZY_MARKER);
  });

  it('leaves no import/export/importScripts in any worker file', () => {
    for (const name of workerFiles(app)) {
      const code = app.js.get(name) ?? '';
      expect(code, name).not.toMatch(/\bimport\s*\(/);
      expect(code, name).not.toMatch(/\bimportScripts\s*\(/);
      expect(code, name).toMatch(/^\(function\(\)\{/);
      expect(() => new vm.Script(code, { filename: name }), name).not.toThrow();
    }
  });

  it('rewrites only the URL of the Worker constructor and keeps { type: "module" }', () => {
    const entry = app.js.get(otherFiles(app)[0] ?? '') ?? '';
    const calls = [...entry.matchAll(/new Worker\(new URL\(`([^`]+)`,``\+import\.meta\.url\),\{type:`module`\}\)/g)];
    expect(calls.map((match) => path.posix.basename(match[1] ?? ''))).toEqual(
      workerFiles(app).sort((a, b) => entry.indexOf(a) - entry.indexOf(b)),
    );
    expect(calls.every((match) => match[1]?.startsWith('/assets/'))).toBe(true);
  });

  it('the RPC worker runs standalone: handshake and call with nothing to load', async () => {
    const scope = runAsClassicWorker(fileFor(app, 'echo'), 'echo.worker.js');
    scope.dispatch({ kind: 'hello', v: 1, init: null });
    await settle();
    expect(scope.posted[0]).toMatchObject({ kind: 'ready', info: { shared: `${SHARED_MARKER}:true` } });
    scope.dispatch({ kind: 'req', id: 1, method: 'echo', params: { x: 1 } });
    await settle();
    expect(scope.posted[1]).toEqual({ kind: 'res', id: 1, ok: true, value: { x: 1 } });
  });

  it('a worker-side dynamic import resolves from the same file', async () => {
    const scope = runAsClassicWorker(fileFor(app, 'lazy'), 'lazy.worker.js');
    scope.dispatch(null);
    await settle();
    expect(scope.posted).toEqual([LAZY_MARKER]);
    const second = runAsClassicWorker(fileFor(app, 'second'), 'second.worker.js');
    expect(second.posted[0]).toBe(`${SHARED_MARKER}:true`);
  });
});

describe('the web build', () => {
  it(
    'turns a worker-side import() into a `worker-chunk-*` file the worker loads (scripts/check-size.ts counts it)',
    async () => {
      const app = await buildFixture(repoConfig('web').worker);
      try {
        const chunks = otherFiles(app).filter((name) => name.startsWith('worker-chunk-'));
        expect(chunks.some((name) => name.startsWith('worker-chunk-lazy-dep-'))).toBe(true);
        expect(fileFor(app, 'lazy')).toMatch(/\bimport\(`\.\/worker-chunk-lazy-dep-/);
      } finally {
        await rm(app.tempDir, { recursive: true, force: true });
      }
    },
    BUILD_TIMEOUT_MS,
  );
});

describe('format alternatives (why the setting matters)', () => {
  it(
    "'es' with default code splitting turns a worker-side import() into a runtime chunk fetch",
    async () => {
      const app = await buildFixture({ format: 'es' });
      try {
        expect(otherFiles(app).some((name) => name.startsWith('lazy-dep-'))).toBe(true);
        expect(fileFor(app, 'lazy')).toMatch(/\bimport\(/);
      } finally {
        await rm(app.tempDir, { recursive: true, force: true });
      }
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    "'es' + codeSplitting: false is the equivalent single-file alternative",
    async () => {
      const app = await buildFixture({ format: 'es', rolldownOptions: { output: { codeSplitting: false } } });
      try {
        expect(otherFiles(app)).toHaveLength(1);
        for (const name of workerFiles(app)) expect(app.js.get(name), name).not.toMatch(/\bimport\s*\(/);
      } finally {
        await rm(app.tempDir, { recursive: true, force: true });
      }
    },
    BUILD_TIMEOUT_MS,
  );
});

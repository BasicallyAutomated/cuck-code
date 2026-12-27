/**
 * The app's service worker build: emits `/sw.js`, the ONE service worker of src/platform/service-worker (its parts:
 * the offline shell, web push, the share target; ./parts.ts there), bundled into ONE classic script (a module service
 * worker is not on the whole engine floor) and preceded by what this build compiled in:
 *
 *   const SW_BUILD = { parts: ['shellCache', 'push'], shell: { version, precache: ['/index.html', …] }, appName };
 *
 * The shell's precache list (only with the `shellCache` part) is the app shell, read from the finished bundle (so it runs after Vite wrote index.html):
 * every same-origin file index.html references (the entry, its stylesheets, the theme-boot and route-preload
 * scripts, the preloaded fonts, the icons, the web manifest), the entry's static imports with their styles, the
 * workers, and the default tab's chunks (so the first screen renders offline). Other tabs' chunks are kept as
 * they load. `version` hashes the list: hashed names change with content, so a deploy that changes any of them is
 * a new sw.js, which is how browsers find an update.
 *
 * Emitted only when some part is compiled in (a web build's switched-on parts, every part in the e2e build: its tests
 * turn them on per page with `?shellCache`, `?push`, `?shareTarget`); never for Tauri. No sw.js means an old
 * registration can only be removed by the app itself, which it does when no part is wanted (src/app/offline).
 */
import { createHash } from 'node:crypto';
import { build, type Plugin, type Rolldown } from 'vite';
import type { SwPart } from '../../src/platform/service-worker/parts.ts';
import { importBrand } from '../vite-plugin-brand/load-brand.ts';

type OutputBundle = Rolldown.OutputBundle;
type OutputChunk = Rolldown.OutputChunk;

export interface ServiceWorkerOptions {
  /** The parts this build compiles in (none: no sw.js). */
  readonly parts: readonly SwPart[];
  /** The brand file (its app name is the title of a push that came without one). */
  readonly brandFile: string;
  /** Absolute path of the service worker's entry module. */
  readonly worker: string;
  /** Absolute path of the default tab's route module (its chunks are precached too). */
  readonly defaultRoute: string;
  /** Vite/Rolldown targets for the worker bundle (config/targets.ts). */
  readonly target: readonly string[];
  /** Worker bundles in the output (precached: the app cannot start without them). */
  readonly workers: RegExp;
}

const isChunk = (output: OutputBundle[string] | undefined): output is OutputChunk => output?.type === 'chunk';

/** Same-origin URLs a document references in `src` and `href` attributes (absolute paths only). */
export function documentUrls(html: string): string[] {
  return [...html.matchAll(/\s(?:src|href)="(\/[^"/][^"]*)"/g)].map((match) => match[1] ?? '').filter(Boolean);
}

/** A built ES module's static imports of sibling files (`from"./x.js"`, `import"./x.js"`), as bundle file names. */
export function workerStaticImports(fileName: string, code: string): string[] {
  const dir = fileName.includes('/') ? fileName.slice(0, fileName.lastIndexOf('/') + 1) : '';
  return [...code.matchAll(/(?:\bfrom|\bimport)\s*["'`]\.\/([\w.-]+\.js)["'`]/g)].map(
    (match) => dir + (match[1] ?? ''),
  );
}

/** The shell's files: see the module note. URLs under `base`, index.html first, no duplicates. */
export function shellFiles(
  bundle: OutputBundle,
  options: Pick<ServiceWorkerOptions, 'defaultRoute' | 'workers'>,
  base: string,
): string[] {
  const files = new Set<string>();
  const visit = (fileName: string): void => {
    if (files.has(fileName)) return;
    const output = bundle[fileName];
    if (!isChunk(output)) return;
    files.add(fileName);
    for (const style of output.viteMetadata?.importedCss ?? []) files.add(style);
    for (const next of output.imports) visit(next);
  };
  for (const output of Object.values(bundle)) {
    if (!isChunk(output)) continue;
    if (output.isEntry || output.facadeModuleId === options.defaultRoute) visit(output.fileName);
  }
  // A worker and the chunks it imports statically (a web worker is an ES module: api.worker shares a few modules with
  // its on-demand fragments). The fragments themselves are cached when first fetched, like other tabs' chunks.
  const visitWorker = (fileName: string): void => {
    const output = bundle[fileName];
    if (files.has(fileName) || output === undefined) return;
    files.add(fileName);
    for (const imported of workerStaticImports(
      fileName,
      output.type === 'chunk' ? output.code : String(output.source),
    )) {
      visitWorker(imported);
    }
  };
  for (const name of Object.keys(bundle)) if (options.workers.test(name)) visitWorker(name);
  const html = bundle['index.html'];
  const referenced = html?.type === 'asset' ? documentUrls(String(html.source)) : [];
  const urls = [...referenced, ...[...files].map((file) => `${base}${file}`)];
  return [`${base}index.html`, ...new Set(urls.filter((url) => url !== `${base}index.html`))];
}

/** The worker entry bundled into one classic script (no imports left), minified. */
async function bundleWorker(entry: string, target: readonly string[]): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    publicDir: false,
    build: {
      write: false,
      emptyOutDir: false,
      minify: true,
      target: [...target],
      lib: { entry, formats: ['iife'], name: 'appServiceWorker', fileName: () => 'sw.js' },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[];
  const chunk = outputs.flatMap((output) => output.output).find(isChunk);
  if (chunk === undefined) throw new Error('[shell-cache] the service worker bundle is empty');
  return chunk.code;
}

/** The script that precedes the bundle (exported for tests). */
export function buildHeader(build: { parts: readonly SwPart[]; shell: unknown; appName: string }): string {
  return `const SW_BUILD=${JSON.stringify(build)};\n`;
}

export function serviceWorkerPlugin(options: ServiceWorkerOptions): Plugin {
  let base = '/';
  return {
    name: 'app:service-worker',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    generateBundle: {
      // After Vite's HTML plugin: index.html is in the bundle, with every tag the other plugins injected.
      order: 'post',
      async handler(_output, bundle) {
        if (options.parts.length === 0 || this.environment.config.consumer !== 'client') return;
        let shell: { version: string; precache: string[] } | null = null;
        if (options.parts.includes('shellCache')) {
          const precache = shellFiles(bundle, options, base);
          const version = createHash('sha256').update(precache.join('\n')).digest('hex').slice(0, 16);
          shell = { version, precache };
        }
        const code = await bundleWorker(options.worker, options.target);
        const { app } = await importBrand(options.brandFile);
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `${buildHeader({ parts: options.parts, shell, appName: app.name })}${code}`,
        });
      },
    },
  };
}

/**
 * Route preload — starts the current route's lazy chunks while the entry is still downloading.
 *
 * Without it a cold load is a waterfall: index.html → the entry (the one `initial` chunk, ~250 kB gzip) → the
 * entry runs → the router asks for the route's lazy chunk → the page. The route's chunk and everything it imports
 * were requested only after the entry had downloaded AND run (at 4× CPU throttling, ~470 ms after the HTML).
 * Nothing about the route can be in index.html itself (one static document serves every URL, and the entry has
 * no static imports to `modulepreload`: the `initial` group keeps the first paint in one chunk), so the build
 * emits a tiny external script (`assets/route-preload-<hash>.js`, `async`, first in the head; external because
 * the CSP allows no inline script) holding, for each tab's URL segment, the files its route module needs: its
 * chunk, every chunk that chunk imports statically, and their stylesheets. It reads `location.pathname` and adds
 * `<link rel="modulepreload">` (scripts) and `<link rel="preload" as="style">` (styles) for that route, with
 * the `href` and CORS mode of Vite's own preload helper, which therefore finds them and adds nothing twice.
 *
 * Unknown paths (404s, auth pages) preload nothing. Tauri builds use it as well: the same document, the same
 * early start, from the app bundle.
 *
 * First visits: a lazy module only a first visit shows at once (the consent banner, `firstVisit`) is preloaded, ahead
 * of the route's files, when `localStorage` has no value under its key. Lazy, it was requested only after the entry
 * ran, behind the route's ~100 files on HTTP/1.1's six connections, and painted last: it was the cold load's largest
 * paint (LCP), ~500 ms after the page's first paint.
 *
 * Early workers: a worker has no preload destination (and a `prefetch` ran too late to help: it started with the
 * workers themselves), so the script SPAWNS the workers named in `earlyWorkers` (api.worker: every page's data
 * comes through it), whatever the path, and leaves them in `window.__earlyWorkers` for the app to adopt
 * (src/api/early-worker.ts). The worker downloads and starts while the entry is still downloading and running,
 * instead of after it; it waits for the app's handshake like any other. One that fails to load is marked, and the
 * app spawns its own.
 */
import type { Plugin, Rolldown } from 'vite';

type OutputBundle = Rolldown.OutputBundle;
type OutputChunk = Rolldown.OutputChunk;

export interface PreloadRoute {
  /** The route's first URL segment (`chat`, `people`). */
  readonly segment: string;
  /** Absolute path of its lazy route module (the router's `load`). */
  readonly module: string;
  /** Other lazy modules the route loads with its module (the tab's catalog: its manifest's `copy`), absolute paths. */
  readonly with?: readonly string[];
}

export interface RoutePreloadOptions {
  readonly routes: readonly PreloadRoute[];
  /** The segment `/` redirects to (the default route). */
  readonly index: string;
  /** Workers the script spawns at once, by worker name (`new Worker(…, { name })`): how to find each one's file. */
  readonly earlyWorkers?: Readonly<Record<string, RegExp>>;
  /** Lazy modules (absolute paths) preloaded first while `localStorage` has nothing under `storageKey`. */
  readonly firstVisit?: readonly { readonly storageKey: string; readonly module: string }[];
}

/** The files to preload for one route, as the bundle names them (`assets/route-<hash>.js`). */
export interface RouteFiles {
  readonly js: readonly string[];
  readonly css: readonly string[];
}

/** What the script needs: each URL segment's files (relative to `prefix`, the base URL) and the index segment. */
export interface PreloadMap {
  readonly prefix: string;
  readonly index: string;
  readonly routes: Readonly<Record<string, RouteFiles>>;
  /** The workers to spawn at once: name → file. */
  readonly workers: Readonly<Record<string, string>>;
  /** Files preloaded first while their storage key is unset. */
  readonly firstVisit?: readonly { readonly storageKey: string; readonly files: RouteFiles }[];
}

const isChunk = (output: OutputBundle[string] | undefined): output is OutputChunk => output?.type === 'chunk';

/** The entry chunks and their static closure: index.html requests those already. */
function entryClosure(bundle: OutputBundle): Set<string> {
  const loaded = new Set<string>();
  const visit = (fileName: string): void => {
    if (loaded.has(fileName)) return;
    loaded.add(fileName);
    const output = bundle[fileName];
    if (isChunk(output)) for (const next of output.imports) visit(next);
  };
  for (const output of Object.values(bundle)) if (isChunk(output) && output.isEntry) visit(output.fileName);
  return loaded;
}

/** `chunk` and every chunk it imports statically (transitively), minus `loaded`; and their stylesheets. */
export function routeFiles(bundle: OutputBundle, chunk: OutputChunk, loaded: ReadonlySet<string>): RouteFiles {
  const js: string[] = [];
  const css = new Set<string>();
  const visit = (fileName: string): void => {
    if (loaded.has(fileName) || js.includes(fileName)) return;
    const output = bundle[fileName];
    if (!isChunk(output)) return;
    js.push(fileName);
    for (const style of output.viteMetadata?.importedCss ?? []) css.add(style);
    for (const next of output.imports) visit(next);
  };
  visit(chunk.fileName);
  return { js, css: [...css] };
}

/** The preload map of a bundle: each route whose module became a chunk. */
export function preloadMap(
  bundle: OutputBundle,
  { routes, index, earlyWorkers = {}, firstVisit = [] }: RoutePreloadOptions,
  prefix: string,
): PreloadMap {
  const loaded = entryClosure(bundle);
  const byModule = new Map<string, OutputChunk>();
  for (const output of Object.values(bundle)) {
    if (isChunk(output) && output.facadeModuleId !== null) byModule.set(output.facadeModuleId, output);
  }
  const map: Record<string, RouteFiles> = {};
  for (const route of routes) {
    const chunk = byModule.get(route.module);
    if (chunk === undefined) continue;
    const files = [chunk, ...(route.with ?? []).flatMap((module) => byModule.get(module) ?? [])].map((each) =>
      routeFiles(bundle, each, loaded),
    );
    map[route.segment] = {
      js: [...new Set(files.flatMap((each) => each.js))],
      css: [...new Set(files.flatMap((each) => each.css))],
    };
  }
  const workers: Record<string, string> = {};
  for (const [name, file] of Object.entries(earlyWorkers)) {
    const output = Object.values(bundle).find((candidate) => file.test(candidate.fileName));
    if (output === undefined)
      throw new Error(`route-preload: no bundle file matches the ${name} worker (${String(file)})`);
    workers[name] = output.fileName;
  }
  const first = firstVisit.flatMap(({ storageKey, module }) => {
    const chunk = byModule.get(module);
    return chunk === undefined ? [] : [{ storageKey, files: routeFiles(bundle, chunk, loaded) }];
  });
  return { prefix, index, routes: map, workers, ...(first.length > 0 ? { firstVisit: first } : {}) };
}

/**
 * The script's source: self-contained, runs once. Spawns the early workers into `window.__earlyWorkers`
 * (`{ worker, failed }` each), then adds the route's `<link>` elements to `<head>`.
 */
export function preloadScript({ prefix, index, routes, workers, firstVisit = [] }: PreloadMap): string {
  return `(()=>{const p=${JSON.stringify(prefix)};const m=${JSON.stringify(routes)};const w=${JSON.stringify(workers)};const v=${JSON.stringify(firstVisit)};
const e=window.__earlyWorkers={};for(const n of Object.keys(w)){try{const s={worker:new Worker(p+w[n],{type:'module',name:n}),failed:false};
s.worker.addEventListener('error',()=>{s.failed=true;},{once:true});e[n]=s;}catch{}}
const add=(rel,as,file)=>{const l=document.createElement('link');l.rel=rel;l.as=as;l.crossOrigin='';l.href=p+file;document.head.append(l);};
const load=(f)=>{for(const file of f.js)add('modulepreload','script',file);for(const file of f.css)add('preload','style',file);};
for(const x of v){let seen=true;try{seen=localStorage.getItem(x.storageKey)!==null;}catch{}if(!seen)load(x.files);}
const f=m[location.pathname.split('/')[1]||${JSON.stringify(index)}];if(f)load(f);})();
`;
}

export function routePreloadPlugin(options: RoutePreloadOptions): Plugin {
  let base = '/';
  let scriptUrl: string | undefined;
  return {
    name: 'app:route-preload',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    generateBundle(_options, bundle) {
      // Runs before Vite's own HTML generateBundle (plugin order), which applies transformIndexHtml below.
      if (this.environment.config.consumer !== 'client') return;
      const reference = this.emitFile({
        type: 'asset',
        name: 'route-preload.js',
        source: preloadScript(preloadMap(bundle, options, base)),
      });
      scriptUrl = `${base}${this.getFileName(reference)}`;
    },
    transformIndexHtml: {
      handler(_html, ctx) {
        if (ctx.bundle === undefined || scriptUrl === undefined) return undefined;
        return [{ tag: 'script', attrs: { src: scriptUrl, async: true }, injectTo: 'head-prepend' }];
      },
    },
  };
}

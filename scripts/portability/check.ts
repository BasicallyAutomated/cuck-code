/**
 * The portability check (A1.18 harness): each package mounts in a BARE host — a Vite build with no app or
 * server code of its own, React from the host (never the package's), nothing else — and its built output passes the
 * rules a plugin host enforces (docs/w0/A0.11-plugin-host.md § 7):
 *
 *  - `eval`: no `eval(`, `new Function(`, `Function(` or computed `import(` anywhere in the built JS (AutoHUB's
 *    bundle scan refuses them; CodeMirror/xterm addons and schema compilers are where they hide);
 *  - `app-code`: no module from the repo's `src/` or `server/` reached the bundle (a package that needs the app is
 *    not a package yet);
 *  - `react-copies`: exactly one React reached the bundle, the host's (a package bundling its own breaks hooks);
 *  - `global-css`: no rule in the emitted CSS targets `:root`, `html`, `body` or `*` (the kit's styles stay its own);
 *  - `mount`: the built bundle runs in a DOM (jsdom), imports the package and renders into the host's root;
 *  - `host-react`: no source file imports a React API the oldest host React lacks (`useEffectEvent`, `Activity`…)
 *    from 'react'; a portable stand-in or nothing (scripts/portability/host-react.ts).
 *
 * Usage: node scripts/portability/check.ts [--package <name>=<dir>]... [--keep]
 *   With no --package, the packages in PORTABLE_PACKAGES (scripts/portability/packages.ts). Exits 1 on any finding.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { build, createLogger, type Plugin } from 'vite';
import { REPO_ROOT } from '../lib/paths.ts';
import { scanPackageHostReact } from './host-react.ts';
import { PORTABLE_PACKAGES, type PortablePackage } from './packages.ts';

export type FindingKind = 'eval' | 'app-code' | 'react-copies' | 'global-css' | 'mount' | 'build' | 'host-react';

export interface Finding {
  readonly kind: FindingKind;
  readonly detail: string;
}

export interface PackageReport {
  readonly name: string;
  readonly findings: readonly Finding[];
  /** What the mounted host reported: the package's export names. */
  readonly exportNames: readonly string[] | null;
  readonly outDir: string;
}

const HOST_DIR = path.join(import.meta.dirname, 'bare-host');
const HOST_ENTRY = path.join(HOST_DIR, 'host.ts');
const PACKAGE_ID = 'portability:package';
const MOUNT_ID = 'portability:mount';
const NO_MOUNT = '\0portability:no-mount';

/** Sources in the built JS that a plugin host refuses. Comments and strings are not parsed out: say so, don't hide. */
const EVAL_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/(?<![\w$.])eval\s*\(/g, 'eval('],
  [/\bnew\s+Function\s*\(/g, 'new Function('],
  [/(?<![\w$.])(?<!new\s+)Function\s*\(\s*["'`]/g, 'Function("…")'],
  [/(?<![\w$.])import\s*\(\s*(?!["'`])/g, 'computed import('],
];

/**
 * A selector that starts at the document instead of the kit's own elements. `.kit *` stays inside the kit, and so
 * does `:root[data-theme='dark'] .kit`: a selector that names a class or an id of the kit is scoped to it, whatever
 * document state it also reads. Only a selector with no class or id at all, starting at the document, is global.
 */
const GLOBAL_SELECTOR = /^(?::root|html|body|\*)(?![\w-])/;
const SCOPED_BY_NAME = /[.#][\w-]/;

export function scanJs(code: string, file: string): Finding[] {
  const findings: Finding[] = [];
  for (const [pattern, label] of EVAL_PATTERNS) {
    for (const match of code.matchAll(pattern)) {
      const at = match.index;
      findings.push({ kind: 'eval', detail: `${file}: ${label} near "${code.slice(Math.max(0, at - 40), at + 40)}"` });
    }
  }
  return findings;
}

export function scanCss(css: string, file: string): Finding[] {
  const findings: Finding[] = [];
  // Selector lists are what precedes each `{` (at-rule preludes included, which name no element). Comments go first:
  // a comment before a rule is not part of its selector.
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const match of bare.matchAll(/([^{}]+)\{/g)) {
    const selector = (match[1] ?? '').trim();
    if (selector.startsWith('@')) continue;
    if (selector.split(',').some((part) => GLOBAL_SELECTOR.test(part.trim()) && !SCOPED_BY_NAME.test(part))) {
      findings.push({ kind: 'global-css', detail: `${file}: ${selector}` });
    }
  }
  return findings;
}

/** Provides the package (and its mount) to the bare host, and records every module the build loads. */
function hostModules(pkg: PortablePackage, seen: Set<string>): Plugin {
  return {
    name: 'portability-host',
    enforce: 'pre',
    resolveId(source) {
      if (source === PACKAGE_ID) return path.join(pkg.dir, pkg.entry);
      if (source === MOUNT_ID) return pkg.mount ?? NO_MOUNT;
      return null;
    },
    load(id) {
      if (id === NO_MOUNT) return 'export default null;';
      seen.add(id);
      return null;
    },
  };
}

function appCode(seen: ReadonlySet<string>, pkg: PortablePackage): Finding[] {
  const roots = ['src', 'server'].map((dir) => path.join(REPO_ROOT, dir) + path.sep);
  return [...seen]
    .map((id) => id.split('?')[0] ?? id)
    .filter(
      (id) => roots.some((root) => id.startsWith(root)) && !id.startsWith(pkg.dir + path.sep) && id !== HOST_ENTRY,
    )
    .sort()
    .map((id) => ({ kind: 'app-code' as const, detail: path.relative(REPO_ROOT, id) }));
}

function reactCopies(seen: ReadonlySet<string>): Finding[] {
  const dirs = new Set<string>();
  for (const id of seen) {
    const match = /^(.*[/\\]node_modules[/\\]react)[/\\]/.exec(id);
    if (match?.[1] !== undefined) dirs.add(match[1]);
  }
  return dirs.size <= 1 ? [] : [{ kind: 'react-copies', detail: [...dirs].join(', ') }];
}

/** Just the jsdom surface the mount uses (jsdom ships no typings; tools/vite-plugin-brand/test-dom.ts does the same). */
interface MountWindow {
  readonly document: { querySelector(selector: string): { getAttribute(name: string): string | null } | null };
  eval(code: string): unknown;
  close(): void;
}
interface JsdomModule {
  readonly JSDOM: new (html: string, options: Readonly<Record<string, unknown>>) => { readonly window: MountWindow };
  readonly VirtualConsole: new () => {
    on(event: 'jsdomError', listener: (error: Error) => void): void;
    on(event: 'error', listener: (...args: unknown[]) => void): void;
  };
}
const JSDOM_SPECIFIER = 'jsdom';

async function mountIn(js: string): Promise<{ readonly names: readonly string[] | null; readonly errors: string[] }> {
  const { JSDOM, VirtualConsole } = (await import(JSDOM_SPECIFIER)) as JsdomModule;
  const errors: string[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => errors.push(error.message));
  virtualConsole.on('error', (...args: unknown[]) => errors.push(args.map(String).join(' ')));
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>', {
    runScripts: 'outside-only',
    // A browser host has requestAnimationFrame (the Apps builder's focus and scroll steps use it); jsdom only with this.
    pretendToBeVisual: true,
    virtualConsole,
    url: 'https://host.invalid/',
  });
  try {
    dom.window.eval(js);
    const probe = dom.window.document.querySelector('[data-portability="mounted"]');
    const names = probe === null ? null : (JSON.parse(probe.getAttribute('data-exports') ?? '[]') as string[]);
    return { names, errors };
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
    return { names: null, errors };
  } finally {
    dom.window.close();
  }
}

/** Builds one package into the bare host, scans the output and mounts it. */
export async function checkPackage(pkg: PortablePackage, outRoot: string): Promise<PackageReport> {
  const outDir = path.join(outRoot, pkg.name.replace(/[@/]/g, '_'));
  const seen = new Set<string>();
  const findings: Finding[] = scanPackageHostReact(pkg.dir).map((detail) => ({ kind: 'host-react' as const, detail }));
  try {
    await build({
      configFile: false,
      root: HOST_DIR,
      logLevel: 'silent',
      customLogger: createLogger('silent'),
      plugins: [hostModules(pkg, seen)],
      define: { 'process.env.NODE_ENV': JSON.stringify('production') },
      resolve: { dedupe: ['react', 'react-dom'] },
      build: {
        outDir,
        emptyOutDir: true,
        minify: false,
        cssCodeSplit: false,
        lib: { entry: HOST_ENTRY, formats: ['iife'], name: 'PortabilityHost', fileName: () => 'host.js' },
        rolldownOptions: { checks: { bundlerTimings: false } },
      },
    });
  } catch (error) {
    return {
      name: pkg.name,
      findings: [...findings, { kind: 'build', detail: error instanceof Error ? error.message : String(error) }],
      exportNames: null,
      outDir,
    };
  }
  const files = readdirSync(outDir, { recursive: true, encoding: 'utf8' });
  let js = '';
  for (const file of files) {
    const text = readFileSync(path.join(outDir, file), 'utf8');
    if (file.endsWith('.js')) {
      findings.push(...scanJs(text, file));
      if (file === 'host.js') js = text;
    } else if (file.endsWith('.css')) {
      findings.push(...scanCss(text, file));
    }
  }
  findings.push(...appCode(seen, pkg), ...reactCopies(seen));
  const mounted = await mountIn(js);
  if (mounted.names === null || mounted.errors.length > 0) {
    findings.push({ kind: 'mount', detail: mounted.errors.join('; ') || 'the probe never rendered' });
  }
  return { name: pkg.name, findings, exportNames: mounted.names, outDir };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { package: { type: 'string', multiple: true }, keep: { type: 'boolean', default: false } },
  });
  const packages: PortablePackage[] =
    values.package === undefined
      ? [...PORTABLE_PACKAGES]
      : values.package.map((spec) => {
          const [name = '', dir = ''] = spec.split('=');
          const manifest = JSON.parse(readFileSync(path.join(path.resolve(dir), 'package.json'), 'utf8')) as {
            exports?: Record<string, string> | string;
          };
          const entry = typeof manifest.exports === 'string' ? manifest.exports : (manifest.exports?.['.'] ?? '');
          return { name, dir: path.resolve(dir), entry };
        });
  const outRoot = mkdtempSync(path.join(os.tmpdir(), 'portability-'));
  let failed = false;
  for (const pkg of packages) {
    const report = await checkPackage(pkg, outRoot);
    const ok = report.findings.length === 0;
    failed ||= !ok;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${report.name}: ${String(report.exportNames?.length ?? 0)} exports mounted`);
    for (const finding of report.findings) console.log(`       ${finding.kind}: ${finding.detail}`);
  }
  if (values.keep) console.log(`built hosts kept in ${outRoot}`);
  else rmSync(outRoot, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}

if (import.meta.main) await main();

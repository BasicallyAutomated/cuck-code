/**
 * What the in-app files preview (`/pf/…`) may serve from a project's working tree, and the page list it shows when
 * the project has no `index.html` at its root (2026-11-26).
 *
 * The preview serves the tree AS IT IS, and the page runs the project's own code under a CSP that is only a sandbox
 * (no network limit). So what a page could fetch is limited here, by the file's REAL path (encoded names and symlinks
 * resolve first): no dot-file or dot-folder (`.env`, `.git`, `.ssh`, `.npmrc`; `.well-known` aside), never the app's
 * data folder, never a key or certificate file. Vite's dev server refuses the same kind of files by default.
 *
 * And it reads a path as a static host does (`filesPreviewTarget`, 2026-11-29: an Astro project's Preview tab said
 * "Not found."): a project with no `index.html` of its own stands for its BUILT site (the first build folder with one,
 * `dist/` for Astro and Vite), a folder asked for without its trailing slash (`./approach`, as a site's links are
 * written) goes to the folder so the page's relative paths resolve inside it, and a clean URL finds its `.html`.
 *
 * A project with neither but a dev script (a monorepo's web app, 2026-12-07) is offered its dev server (./dev-server.ts)
 * instead of a list of whatever nested .html files it has.
 */
import { readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { servedFile, staticTarget } from './bundle.ts';
import { devServerOf, type DevServer } from './dev-server.ts';

const KEY_FILE = /\.(pem|key|crt|cer|p12|pfx|jks|keystore|kdbx)$/i;
/** Folders the page list never walks into (they hold no pages of the project's own; a build folder's pages are listed). */
const SKIP_DIRS = new Set(['node_modules', 'target', 'vendor', '__pycache__']);
/**
 * Where site generators build to, in the order they are looked for: Astro, Vite, Parcel (`dist`), Create React App,
 * Docusaurus, SvelteKit's static adapter (`build`), a Next.js export (`out`), Jekyll and Eleventy (`_site`).
 */
export const BUILD_FOLDERS: readonly string[] = ['dist', 'build', 'out', '_site'];
const LIST_DEPTH = 4;
const LIST_MAX = 200;

/** True when a project-relative path (`/`-separated) must not be served by the files preview. */
export function hiddenFromFilesPreview(relative: string, dataFolder: string): boolean {
  const segments = relative.split('/').filter((segment) => segment !== '');
  if (segments.length === 0) return false;
  if (segments[0] === dataFolder) return true;
  if (segments.some((segment) => segment.startsWith('.') && segment !== '.well-known')) return true;
  return KEY_FILE.test(segments[segments.length - 1] ?? '');
}

/** The file a request names, or null when it is missing, outside the folder, or hidden from the preview. */
export async function servedProjectFile(dir: string, rest: string, dataFolder: string): Promise<string | null> {
  const file = await servedFile(dir, rest);
  if (file === null) return null;
  const base = await realpath(dir).catch(() => null);
  if (base === null) return null;
  const relative = path.relative(base, file).split(path.sep).join('/');
  return hiddenFromFilesPreview(relative, dataFolder) ? null : file;
}

/**
 * What a files-preview path stands for:
 *  - `file`: a file of the project to serve;
 *  - `folder`: a folder asked for without its trailing slash, whose page is its `index.html` (answered with a RELATIVE
 *    redirect to `<last segment>/`, so the page's own relative paths resolve inside the folder);
 *  - `built`: the root (`''` or `index.html`) of a project with no `index.html` of its own, whose built site is in
 *    `folder` (answered with a relative redirect to `<folder>/`);
 *  - `dev`: that root with no built site, in a project with a dev script: the offer of its dev server;
 *  - `pages`: that root with no built site or dev script: the page list;
 *  - `missing`.
 */
export type FilesPreviewTarget =
  | { readonly kind: 'file'; readonly file: string }
  | { readonly kind: 'folder' }
  | { readonly kind: 'built'; readonly folder: string }
  | { readonly kind: 'dev'; readonly server: DevServer }
  | { readonly kind: 'pages' }
  | { readonly kind: 'missing' };

export async function filesPreviewTarget(dir: string, rest: string, dataFolder: string): Promise<FilesPreviewTarget> {
  // The static host's reading (./bundle.ts `staticTarget`), every lookup through the hidden-file guard.
  const serve = (path: string): Promise<string | null> => servedProjectFile(dir, path, dataFolder);
  const found = await staticTarget(rest, serve);
  if (found.kind !== 'missing' || (rest !== '' && rest !== 'index.html')) return found;
  for (const folder of BUILD_FOLDERS) {
    if ((await serve(`${folder}/index.html`)) !== null) return { kind: 'built', folder };
  }
  const server = await devServerOf(dir, dataFolder);
  return server === null ? { kind: 'pages' } : { kind: 'dev', server };
}

/** The project's HTML pages (project-relative), shallow first, at most 200, skipping hidden and dependency folders. */
export async function projectPages(dir: string, dataFolder: string): Promise<readonly string[]> {
  const found: string[] = [];
  let level: string[] = [''];
  for (let depth = 0; depth < LIST_DEPTH && level.length > 0 && found.length < LIST_MAX; depth += 1) {
    const next: string[] = [];
    for (const folder of level) {
      const entries = await readdir(path.join(dir, folder), { withFileTypes: true }).catch(() => []);
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        const relative = folder === '' ? entry.name : `${folder}/${entry.name}`;
        if (hiddenFromFilesPreview(relative, dataFolder)) continue;
        if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) next.push(relative);
        else if (entry.isFile() && /\.html?$/i.test(entry.name) && found.length < LIST_MAX) found.push(relative);
      }
    }
    level = next;
  }
  return found;
}

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

const shell = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font:15px/1.5 system-ui,sans-serif;margin:2rem;color:#1c1c21;background:#fafafa}@media (prefers-color-scheme:dark){body{color:#ececf0;background:#16161a}a{color:#8ab4ff}}code{font:13px ui-monospace,monospace}li{margin:.25rem 0}</style></head><body>${body}</body></html>`;

/** The page shown at the root of a project that runs with a dev server: which one, and how to open it live. */
export function devServerHtml(server: DevServer): string {
  const command = escapeHtml(server.command.join(' '));
  const where = server.folder === '.' ? '' : ` in <code>${escapeHtml(server.folder)}</code>`;
  return shell(
    'Dev server',
    `<p>This project runs with a dev server${where} (<code>${escapeHtml(server.script)}</code>), so its page is not a file this tab can show.</p>` +
      `<p>Open its <strong>live preview</strong>: ask the agent to open the preview (it sets it up and starts <code>${command}</code>), or set it up yourself in the Code tab’s Previews panel with port <code>${String(server.port)}</code> and the command <code>${command}</code>.</p>` +
      "<p>The live preview is served under its own link path, so a page that loads root-absolute URLs (<code>/assets/…</code>, Vite's <code>/@vite/client</code>, <code>next dev</code>) does not load there: preview a build with relative URLs (Vite <code>base: './'</code>) or a static export with page-relative URLs instead.</p>",
  );
}

/** The page shown at the root when the project has no `index.html`: its pages as links, or a note that it has none. */
export function pagesIndexHtml(pages: readonly string[]): string {
  const items =
    pages.length === 0
      ? '<p>This project has no HTML page yet. Ask the agent for one, or add an <code>index.html</code>: it shows here as soon as it is saved.</p>'
      : `<p>There is no <code>index.html</code> at the project's root. Its pages:</p><ul>${pages
          .map(
            (page) =>
              `<li><a href="${escapeHtml(page.split('/').map(encodeURIComponent).join('/'))}">${escapeHtml(page)}</a></li>`,
          )
          .join('')}</ul>`;
  return shell('Pages', items);
}

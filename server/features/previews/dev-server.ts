/**
 * A project's dev server, read from its `package.json` scripts (backlog preview-dev-server-gap, 2026-12-07): a monorepo
 * has no page of its own at its root, so the files preview offers this instead of listing nested .html files, and
 * `open_preview` on a project with no live preview yet sets it up as one (./service.ts `setUpDevServer`; the process
 * is started on wake, through ./processes.ts).
 *
 * Which script: the root's `dev`, unless it only fans out to the workspace (turbo, nx, `pnpm -r`, …); then a nested
 * package's (`apps/*` first, a known web dev tool first), at most two folders deep, never in a dependency, hidden or
 * data folder. Which port: one the script names (`--port 4000`, `-p 4000`), else the tool's own default (Vite 5173,
 * Astro 4321, …), else 3000, which the server is told as `PORT` (Next.js, Create React App, Nuxt and most Node
 * servers listen on it).
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { hiddenFromFilesPreview } from './files-preview.ts';

export interface DevServer {
  /** The package's folder, project-relative (`.` for the root). */
  readonly folder: string;
  /** Its `package.json`, project-relative. */
  readonly source: string;
  /** The `dev` script's own text. */
  readonly script: string;
  /** What the preview runs, from the project's root. */
  readonly command: readonly string[];
  readonly port: number;
}

const SKIP = new Set(['node_modules', 'vendor', 'target', 'dist', 'build', 'out', 'coverage']);
/** A root script that only runs its workspace packages' own (it has no one port to preview). */
const FANS_OUT =
  /\b(turbo|nx|lerna|concurrently|npm-run-all|run-p|wireit)\b|\bpnpm\b.*\s(-r|--recursive|--filter|-F)\b|\byarn\s+workspaces?\b|--workspaces?\b/;
/** Tools whose dev server is a web page, and their default ports. */
const TOOL_PORTS: readonly (readonly [RegExp, number])[] = [
  [/\bastro\b/, 4321],
  [/\bng\s+serve\b/, 4200],
  [/\bparcel\b/, 1234],
  [/\bgatsby\b/, 8000],
  [/\bwebpack(-dev-server|\s+serve)\b|\beleventy\b/, 8080],
  [/\b(vite|svelte-kit)\b/, 5173],
  [/\b(next|react-scripts|nuxt|nuxi|remix)\b/, 3000],
];
const DEFAULT_PORT = 3000;

async function devScript(dir: string, folder: string): Promise<string | null> {
  const text = await readFile(path.join(dir, folder, 'package.json'), 'utf8').catch(() => null);
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || !('scripts' in parsed)) return null;
    const scripts: unknown = parsed.scripts;
    if (typeof scripts !== 'object' || scripts === null || !('dev' in scripts)) return null;
    const dev: unknown = scripts.dev;
    return typeof dev === 'string' && dev.trim() !== '' ? dev : null;
  } catch {
    return null;
  }
}

/** The port a dev script's server listens on (see the header). */
export function devServerPort(script: string): number {
  const named = /(?:--port[=\s]+|\s-p\s+)(\d{2,5})\b/.exec(script);
  const port = named === null ? NaN : Number(named[1]);
  if (port >= 1 && port <= 65535) return port;
  return TOOL_PORTS.find(([tool]) => tool.test(script))?.[1] ?? DEFAULT_PORT;
}

async function packageManager(dir: string): Promise<'pnpm' | 'yarn' | 'bun' | 'npm'> {
  const names = new Set(await readdir(dir).catch(() => []));
  if (names.has('pnpm-lock.yaml') || names.has('pnpm-workspace.yaml')) return 'pnpm';
  if (names.has('yarn.lock')) return 'yarn';
  if (names.has('bun.lock') || names.has('bun.lockb')) return 'bun';
  return 'npm';
}

function commandFor(manager: 'pnpm' | 'yarn' | 'bun' | 'npm', folder: string): readonly string[] {
  if (folder === '.') return [manager, 'run', 'dev'];
  const flag = manager === 'pnpm' ? '--dir' : manager === 'npm' ? '--prefix' : '--cwd';
  return [manager, flag, folder, 'run', 'dev'];
}

/** Package folders one and two levels down (`apps/web`, `site`), sorted, skipping what is never the project's own. */
async function nestedFolders(dir: string, dataFolder: string): Promise<string[]> {
  const found: string[] = [];
  let level = [''];
  for (let depth = 0; depth < 2; depth += 1) {
    const next: string[] = [];
    for (const parent of level) {
      const entries = await readdir(path.join(dir, parent), { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const relative = parent === '' ? entry.name : `${parent}/${entry.name}`;
        if (!entry.isDirectory() || SKIP.has(entry.name) || hiddenFromFilesPreview(relative, dataFolder)) continue;
        next.push(relative);
      }
    }
    found.push(...next);
    level = next;
  }
  return found.sort();
}

/** The project's dev server (see the header), or null when it has no `dev` script to run. */
export async function devServerOf(dir: string, dataFolder: string): Promise<DevServer | null> {
  const manager = await packageManager(dir);
  const make = (folder: string, script: string): DevServer => ({
    folder,
    source: folder === '.' ? 'package.json' : `${folder}/package.json`,
    script,
    command: commandFor(manager, folder),
    port: devServerPort(script),
  });
  const root = await devScript(dir, '.');
  if (root !== null && !FANS_OUT.test(root)) return make('.', root);
  const nested: DevServer[] = [];
  for (const folder of await nestedFolders(dir, dataFolder)) {
    const script = await devScript(dir, folder);
    if (script !== null) nested.push(make(folder, script));
  }
  const web = (server: DevServer) => TOOL_PORTS.some(([tool]) => tool.test(server.script));
  const rank = (server: DevServer) => (web(server) ? 0 : 2) + (server.folder.startsWith('apps/') ? 0 : 1);
  const best = [...nested].sort((a, b) => rank(a) - rank(b))[0];
  return best ?? (root === null ? null : make('.', root));
}

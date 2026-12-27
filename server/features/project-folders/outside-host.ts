/**
 * Local mode's reach outside the project folder (A1.22; 2026-11-17). A session's own tool host is confined to its project folder, so a
 * write elsewhere could never happen, however it was granted. In local mode the session's port is this router: a
 * file call whose path is ABSOLUTE and outside the project folder goes to a second host rooted at `/` on the person's
 * machine (same permission mode, same prompts); every other call, commands included, goes to the project's own host.
 *
 * The folder gate sits ABOVE this router (./wiring.ts), so a write outside still needs the project's setting and a
 * stated reason, and is shown and logged; reads outside are a host-root matter, as the design says. Commands keep the
 * project host (and its sandbox when that is on): this widens only the file tools.
 */
import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ToolResult } from '../../../packages/tool-host/src/protocol/index.ts';
import { inProcessToolHost, type ToolHostPort } from '@cuckcode/agent-runtime';
import type { ToolHost } from '../../../packages/tool-host/src/host/index.ts';
import { createNodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import { isWithin, normalizeAbsolute } from '@cuckcode/agent-runtime/tools';

/** The file tools whose `path` (or `from`/`to`) may name a place outside the project. */
const FILE_TOOLS = new Set<string>(['fs.read', 'fs.write', 'fs.edit', 'fs.delete', 'fs.move', 'fs.stat', 'fs.list']);

/** Whether `call` names an absolute path outside `projectDir` (POSIX hosts). */
export function namesOutside(tool: string, input: unknown, projectDir: string): boolean {
  if (!FILE_TOOLS.has(tool) || typeof input !== 'object' || input === null) return false;
  const value = input as { readonly path?: unknown; readonly from?: unknown; readonly to?: unknown };
  const project = normalizeAbsolute(projectDir);
  return [value.path, value.from, value.to].some(
    (each) => typeof each === 'string' && path.posix.isAbsolute(each) && !isWithin(project, normalizeAbsolute(each)),
  );
}

/**
 * The router. `outer` opens the host rooted at `/` the first time a call needs it; a move with one end inside the
 * project has that end made absolute, so the outer host sees both ends.
 */
export function outsideRoutedPort(
  inner: ToolHostPort,
  outer: () => Promise<ToolHostPort>,
  projectDir: string,
): ToolHostPort {
  let opened: Promise<ToolHostPort> | null = null;
  let mode: Parameters<ToolHostPort['setMode']>[0] | null = null;
  const asks: Parameters<ToolHostPort['onPermissionRequest']>[0][] = [];
  const uninstalls: (() => void)[] = [];
  const outerPort = (): Promise<ToolHostPort> =>
    (opened ??= outer().then(async (port) => {
      if (mode !== null) await port.setMode(mode);
      for (const ask of asks) uninstalls.push(port.onPermissionRequest(ask));
      return port;
    }));
  const absolute = (value: unknown): unknown =>
    typeof value === 'string' && !path.posix.isAbsolute(value) ? path.posix.join(projectDir, value) : value;
  return {
    hello: () => inner.hello(),
    async setMode(next) {
      mode = next;
      await inner.setMode(next);
      if (opened !== null) await (await opened).setMode(next);
    },
    onPermissionRequest(handler) {
      asks.push(handler);
      const innerOff = inner.onPermissionRequest(handler);
      if (opened !== null) void opened.then((port) => uninstalls.push(port.onPermissionRequest(handler)));
      return () => {
        innerOff();
        for (const off of uninstalls.splice(0)) off();
        asks.splice(asks.indexOf(handler), 1);
      };
    },
    async call(call, options) {
      if (!namesOutside(call.tool, call.input, projectDir)) return inner.call(call, options);
      const input =
        call.tool === 'fs.move'
          ? {
              ...(call.input as object),
              from: absolute((call.input as { from?: unknown }).from),
              to: absolute((call.input as { to?: unknown }).to),
            }
          : call.input;
      return (await outerPort()).call({ ...call, input } as typeof call, options);
    },
  };
}

/** The host rooted at `/` the router opens on first need (file tools only), and its disposal. */
export function machineRootHost(): { readonly port: () => Promise<ToolHostPort>; dispose(): Promise<void> } {
  let made: Promise<ToolHost> | null = null;
  return {
    port: async () => {
      made ??= createNodeToolHost({
        root: '/',
        git: false,
        pty: null,
        lsp: false,
        enforce: false,
        permissions: { mode: 'ask' },
      });
      return inProcessToolHost(await made);
    },
    async dispose() {
      if (made !== null) await (await made).dispose();
      made = null;
    },
  };
}

/**
 * The gate makes the session's scratch folder with a `.keep` write through the port before a command runs; on this
 * machine's own disk that is done here instead, so the person is never asked to allow the harness's own folder (in
 * Manual mode that write would be a prompt of its own). Anything else goes to `inner`.
 *
 * The scratch folders' parent (`.cuckcode/scratch/`) is kept out of git in the checkout's `.git/info/exclude` (local
 * to the checkout, never committed; the worktrees' folder is listed there the same way): found 2026-11-28, every
 * session's scratch folder showed as untracked work in `git status`, where a `git add -A` would commit it.
 */
export function scratchKept(inner: ToolHostPort, projectDir: string, scratch: string): ToolHostPort {
  const keep = `${scratch}/.keep`;
  return {
    hello: () => inner.hello(),
    setMode: (mode) => inner.setMode(mode),
    onPermissionRequest: (handler) => inner.onPermissionRequest(handler),
    async call(call, options) {
      const target = (call.input as { readonly path?: unknown }).path;
      if (call.tool !== 'fs.write' || target !== keep) return inner.call(call, options);
      const folder = path.join(projectDir, ...scratch.split('/'));
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await writeFile(path.join(folder, '.keep'), '', { mode: 0o600 });
      await excludeFromGit(projectDir, path.posix.dirname(scratch));
      // The gate reads no more than `ok` from it (the call is fs.write, so this is its output's shape).
      const made: ToolResult<'fs.write'> = { ok: true, output: { path: keep, etag: '', size: 0, created: true } };
      return made;
    },
  };
}

/**
 * Lists `/<folder>/` in `projectDir`'s `.git/info/exclude` once (a no-op when it is listed, or when `projectDir` has no
 * `.git` folder of its own: no repository, or a linked worktree, whose `.git` is a file). Best effort: git keeping a
 * scratch folder in view must never stop the command it was made for.
 */
export async function excludeFromGit(projectDir: string, folder: string): Promise<void> {
  if (folder === '.' || folder === '' || folder.startsWith('..')) return;
  try {
    if (!(await stat(path.join(projectDir, '.git'))).isDirectory()) return;
    const exclude = path.join(projectDir, '.git', 'info', 'exclude');
    const line = `/${folder.replace(/^\/+|\/+$/g, '')}/`;
    const text = await readFile(exclude, 'utf8').catch(() => '');
    if (text.split('\n').some((entry) => entry.trim() === line)) return;
    await mkdir(path.dirname(exclude), { recursive: true });
    await appendFile(exclude, `${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`);
  } catch {
    // No repository, or its exclude cannot be written: the folder just stays visible to git.
  }
}

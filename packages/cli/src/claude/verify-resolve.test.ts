/**
 * Proof (cc/areas-link, 2026-11-21; each sub-project is an area,
 * a worktree is the same project): on a REAL git repository in a temp folder,
 *
 *   1 RESOLVE   a linked root, a subfolder of it (the rest is the focus), a promoted area's own exact link
 *               (`plugins/tabletop`, it wins over the root's), a `git worktree add` tree (its main repo's project,
 *               the same focus, rooted in the worktree), a worktree nested inside the linked folder (still the
 *               worktree's place, never a `.claude/worktrees/…` focus) and an unlinked repo (nothing: the caller asks);
 *   2 SETUP     `claude setup --worktrees` writes the hooks (into `.claude/settings.local.json`, which git then
 *               ignores through `info/exclude`, never `.gitignore`) and the MCP server, naming the project, into every
 *               worktree; an old hook in the shared `.claude/settings.json` moves to the local file naming the
 *               project, the rest of the shared file kept; `cuck mcp --project` sends the project and focus
 *   3 RESUME    a session reopens where it ran when that still resolves to its project, else in the project folder
 *   4 CONFINED  (review fix 2026-11-21) outside git only an exact link answers, so a linked home folder never widens
 *               an unlinked folder under it (or its tool root) to the home folder; the home folder and `/` are never
 *               an ancestor link even inside a git checkout; headless `ensureProject` refuses to make a project of
 *               the home folder or `/` (and never links it)
 *
 * Negative control: `CC_AREAS_LINK_MUTANT=exact-only` resolves by an exact link only (the old rule): 1 fails (the
 * subfolder, the promoted area's subfolder and both worktrees resolve to nothing), and so does the in-test control.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveFolderLink, type FolderLink, type ResolveFolderOptions } from '@cuckcode/agent-runtime/areas';
import { COMMAND, envName } from '../brand.ts';
import { ensureProject, type Connection } from '../connect.ts';
import { CliError } from '../exit.ts';
import { bridgeMcp, MCP_FOCUS_HEADER, MCP_PROJECT_HEADER } from '../engine/mcp.ts';
import { EXIT } from '../exit.ts';
import { gitCheckoutOf, resolveFolder, worktreesOf } from '../link.ts';
import { cliPaths } from '../paths.ts';
import { SessionStore } from '../sessions.ts';
import { claudeMain } from './index.ts';
import { resumeFolder } from './place.ts';
import { SESSION_END_HOOK, SESSION_START_HOOK, setupClaudeProject } from './setup.ts';

const MUTANT: ResolveFolderOptions =
  process.env['CC_AREAS_LINK_MUTANT'] === 'exact-only' ? { mutant: 'exact-only' } : {};
/** The mock backend's sample project (`getClaudeAccount` knows it): the repo root's project here. */
const P_ROOT = 'proj-tiny-math';
const P_TABLETOP = 'proj-tabletop';

let base = '';
let main = '';
let worktree = '';
let nested = '';
let other = '';
let state = '';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
  });

async function repo(folder: string): Promise<void> {
  await mkdir(path.join(folder, 'plugins', 'tabletop', 'src'), { recursive: true });
  await mkdir(path.join(folder, 'apps', 'web'), { recursive: true });
  await writeFile(path.join(folder, 'plugins', 'tabletop', 'src', 'game.ts'), 'export {};\n');
  await writeFile(path.join(folder, 'apps', 'web', 'index.ts'), 'export {};\n');
  git(folder, 'init', '-q');
  git(folder, 'add', '-A');
  git(folder, 'commit', '-q', '-m', 'init');
}

beforeAll(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), 'areas-link-')));
  main = path.join(base, 'monorepo');
  worktree = path.join(base, 'monorepo-lane');
  other = path.join(base, 'unlinked');
  state = path.join(base, 'state');
  await mkdir(main, { recursive: true });
  await repo(main);
  git(main, 'worktree', 'add', '-q', '-b', 'lane', worktree);
  nested = path.join(main, '.claude', 'worktrees', 'w1');
  git(main, 'worktree', 'add', '-q', '-b', 'w1', nested);
  await mkdir(other, { recursive: true });
  await repo(other);
  // This machine links the repo root; the server knows the promoted area's own link (it was promoted in place).
  await new SessionStore(path.join(state, 'sessions.json'), main).setProjectId('local', P_ROOT);
}, 60_000);

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

const remote = (): readonly FolderLink[] => [{ folder: path.join(main, 'plugins', 'tabletop'), projectId: P_TABLETOP }];

async function resolveAt(folder: string, options: ResolveFolderOptions = MUTANT) {
  const local = await new SessionStore(path.join(state, 'sessions.json'), folder).links('local');
  return resolveFolder({ folder, local, remote: remote(), options });
}

/** Every case of part 1: what each folder must resolve to. */
async function cases(options: ResolveFolderOptions) {
  return {
    root: await resolveAt(main, options),
    sub: await resolveAt(path.join(main, 'apps', 'web'), options),
    promoted: await resolveAt(path.join(main, 'plugins', 'tabletop'), options),
    promotedSub: await resolveAt(path.join(main, 'plugins', 'tabletop', 'src'), options),
    lane: await resolveAt(path.join(worktree, 'apps', 'web'), options),
    laneTabletop: await resolveAt(path.join(worktree, 'plugins', 'tabletop', 'src'), options),
    nested: await resolveAt(path.join(nested, 'apps'), options),
    unlinked: await resolveAt(path.join(other, 'apps'), options),
  };
}

describe('1: which project and area is this folder', () => {
  it('git sees the worktrees and their main checkout', async () => {
    expect(await gitCheckoutOf(path.join(worktree, 'apps'))).toEqual({ toplevel: worktree, mainCheckout: main });
    expect(await gitCheckoutOf(main)).toEqual({ toplevel: main, mainCheckout: null });
    expect(await worktreesOf(main)).toEqual([main, worktree, nested]);
  });

  it('resolves the root, a subfolder, a promoted area, worktrees, and nothing for an unlinked repo', async () => {
    const got = await cases(MUTANT);
    expect(got.root).toMatchObject({ projectId: P_ROOT, via: 'exact', focusPath: null, root: main });
    expect(got.sub).toMatchObject({ projectId: P_ROOT, via: 'ancestor', focusPath: 'apps/web', root: main });
    expect(got.promoted).toMatchObject({ projectId: P_TABLETOP, via: 'exact', focusPath: null });
    expect(got.promotedSub).toMatchObject({ projectId: P_TABLETOP, via: 'ancestor', focusPath: 'src' });
    expect(got.lane).toMatchObject({ projectId: P_ROOT, via: 'worktree', focusPath: 'apps/web', root: worktree });
    expect(got.laneTabletop).toMatchObject({
      projectId: P_TABLETOP,
      via: 'worktree',
      focusPath: 'src',
      root: path.join(worktree, 'plugins', 'tabletop'),
    });
    // Inside the linked folder, but its own checkout: a worktree of the repo, never `.claude/worktrees/w1/apps`.
    expect(got.nested).toMatchObject({ projectId: P_ROOT, via: 'worktree', focusPath: 'apps', root: nested });
    expect(got.unlinked).toBeNull();
  });

  it('negative control: an exact-only resolver misses the subfolder, the area’s subfolder and the worktrees', async () => {
    const old = await cases({ mutant: 'exact-only' });
    expect(old.root?.projectId).toBe(P_ROOT);
    expect(old.sub).toBeNull();
    expect(old.promotedSub).toBeNull();
    expect(old.lane).toBeNull();
    expect(old.nested).toBeNull();
  });
});

describe('2: setup names the project everywhere, and the MCP bridge sends it', () => {
  // A machine-wide git ignore (the person's own) must not hide whether setup keeps the file out of git itself.
  const saved = { global: process.env['GIT_CONFIG_GLOBAL'], xdg: process.env['XDG_CONFIG_HOME'] };
  beforeAll(() => {
    process.env['GIT_CONFIG_GLOBAL'] = '/dev/null';
    process.env['XDG_CONFIG_HOME'] = path.join(base, 'xdg');
  });
  afterAll(() => {
    for (const [name, value] of [
      ['GIT_CONFIG_GLOBAL', saved.global],
      ['XDG_CONFIG_HOME', saved.xdg],
    ] as const) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  });

  const json = async (file: string): Promise<Record<string, unknown>> =>
    JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;

  it('claude setup --worktrees writes into every worktree, naming the project', async () => {
    const out: string[] = [];
    const io = {
      env: {
        ...process.env,
        [envName('CONFIG_DIR')]: path.join(base, 'config'),
        [envName('STATE_DIR')]: state,
      },
      cwd: path.join(main, 'apps', 'web'),
      stdout: { write: (text: string) => out.push(text) },
      stderr: { write: (text: string) => out.push(text) },
    };
    expect(await claudeMain(['setup', '--mock', '--project', P_ROOT, '--worktrees'], io), out.join('')).toBe(EXIT.ok);
    for (const tree of [main, worktree, nested]) {
      const settings = JSON.stringify(await json(path.join(tree, '.claude', 'settings.local.json')));
      expect(settings).toContain(`${SESSION_START_HOOK} --project ${P_ROOT}`);
      expect(settings).toContain(`${SESSION_END_HOOK} --project ${P_ROOT}`);
      // The person's project id never reaches a file the repository would commit.
      expect(git(tree, 'check-ignore', '.claude/settings.local.json').trim()).toBe('.claude/settings.local.json');
      expect(git(tree, 'status', '--porcelain', '--untracked-files=all')).not.toContain('settings.local.json');
      await expect(readFile(path.join(tree, '.claude', 'settings.json'), 'utf8')).rejects.toThrow();
      const servers = (await json(path.join(tree, '.mcp.json')))['mcpServers'] as Record<string, { args: unknown }>;
      expect(servers[COMMAND]?.args).toEqual(['mcp', '--project', P_ROOT]);
    }
    await expect(readFile(path.join(main, '.gitignore'), 'utf8')).rejects.toThrow();
    expect(await readFile(path.join(main, '.git', 'info', 'exclude'), 'utf8')).toContain(
      '/.claude/settings.local.json',
    );
    expect(await claudeMain(['setup', '--mock', '--at', main, '--worktrees'], io)).toBe(EXIT.usage);
  });

  it('moves an old hook out of the shared settings and upgrades the MCP server that names no project', async () => {
    const folder = path.join(base, 'old-setup');
    await mkdir(path.join(folder, '.claude'), { recursive: true });
    await writeFile(
      path.join(folder, '.claude', 'settings.json'),
      JSON.stringify({
        permissions: { allow: ['Bash(ls)'] },
        hooks: {
          SessionStart: [
            { hooks: [{ type: 'command', command: SESSION_START_HOOK }] },
            {
              hooks: [
                { type: 'command', command: 'echo team' },
                { type: 'command', command: `${SESSION_START_HOOK} --project old-id` },
              ],
            },
          ],
          SessionEnd: [{ hooks: [{ type: 'command', command: `${SESSION_END_HOOK} --project old-id` }] }],
          Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }],
        },
      }),
    );
    await writeFile(
      path.join(folder, '.mcp.json'),
      JSON.stringify({ mcpServers: { [COMMAND]: { type: 'stdio', command: COMMAND, args: ['mcp'] } } }),
    );
    await setupClaudeProject(folder, P_ROOT);
    // Only this app's own commands left the shared file; everything else in it stays.
    expect(await json(path.join(folder, '.claude', 'settings.json'))).toEqual({
      permissions: { allow: ['Bash(ls)'] },
      hooks: {
        SessionStart: [{ hooks: [{ type: 'command', command: 'echo team' }] }],
        Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }],
      },
    });
    const hooks = (await json(path.join(folder, '.claude', 'settings.local.json')))['hooks'] as Record<
      string,
      unknown[]
    >;
    expect(hooks['SessionStart']).toHaveLength(1);
    expect(JSON.stringify(hooks['SessionStart'])).toContain(`${SESSION_START_HOOK} --project ${P_ROOT}`);
    expect(JSON.stringify(hooks['SessionEnd'])).toContain(`${SESSION_END_HOOK} --project ${P_ROOT}`);
    const servers = (await json(path.join(folder, '.mcp.json')))['mcpServers'] as Record<string, { args: unknown }>;
    expect(servers[COMMAND]?.args).toEqual(['mcp', '--project', P_ROOT]);
    expect(await setupClaudeProject(folder, P_ROOT)).toEqual({ wrote: [], skipped: [] });
  });

  it('the MCP bridge sends the project and the focus with every message', async () => {
    const seen: Record<string, string>[] = [];
    const fake = (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      seen.push({ ...(init?.headers as Record<string, string>) });
      return Promise.resolve(
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), {
          headers: { 'content-type': 'application/json', 'mcp-session-id': 's' },
        }),
      );
    };
    await bridgeMcp({
      url: 'http://127.0.0.1:1',
      token: 't',
      input: Readable.from([`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`]),
      write: () => undefined,
      fetch: fake,
      place: { projectId: P_ROOT, focusPath: 'plugins/tabletop' },
    });
    expect(seen[0]?.[MCP_PROJECT_HEADER]).toBe(P_ROOT);
    expect(decodeURIComponent(seen[0]?.[MCP_FOCUS_HEADER] ?? '')).toBe('plugins/tabletop');
  });
});

describe('3: --resume reopens a session where it ran', () => {
  const connection = { mock: true, server: 'local' } as unknown as Connection;
  const paths = () => cliPaths({ [envName('STATE_DIR')]: state, [envName('CONFIG_DIR')]: path.join(base, 'config') });

  it('in its own folder when that still resolves to the project, else the project folder', async () => {
    const projectFolder = path.join(base, 'hub-copy');
    await mkdir(projectFolder, { recursive: true });
    const lane = path.join(worktree, 'apps', 'web');
    expect(await resumeFolder(connection, paths(), { projectId: P_ROOT, projectFolder, cwd: lane })).toBe(lane);
    expect(await resumeFolder(connection, paths(), { projectId: P_TABLETOP, projectFolder, cwd: lane })).toBe(
      projectFolder,
    );
    expect(
      await resumeFolder(connection, paths(), { projectId: P_ROOT, projectFolder, cwd: path.join(base, 'gone') }),
    ).toBe(projectFolder);
    expect(await resumeFolder(connection, paths(), { projectId: P_ROOT, projectFolder, cwd: null })).toBe(
      projectFolder,
    );
  });
});

describe('4: a linked home folder or root never widens anything', () => {
  const HOME = '/home/someone';
  const links: readonly FolderLink[] = [{ folder: HOME, projectId: 'p-home' }];

  it('outside git, only an exact link answers', async () => {
    expect(resolveFolderLink(links, `${HOME}/notes/drafts`, null, { home: HOME })).toBeNull();
    expect(resolveFolderLink(links, `${HOME}/notes/drafts`, null)).toBeNull();
    expect(resolveFolderLink(links, HOME, null, { home: HOME })).toMatchObject({ projectId: 'p-home', via: 'exact' });
    // On a real folder: an unlinked, non-git folder under a linked non-git one is nothing (no tool root at the link).
    const outer = path.join(base, 'plain-outer');
    await mkdir(path.join(outer, 'inner'), { recursive: true });
    expect(
      await resolveFolder({ folder: path.join(outer, 'inner'), local: [{ folder: outer, projectId: 'p-outer' }] }),
    ).toBeNull();
  });

  it('the home folder and the filesystem root are never an ancestor, even inside git', () => {
    const dotfiles = { toplevel: HOME, mainCheckout: null };
    expect(resolveFolderLink(links, `${HOME}/code/x`, dotfiles, { home: HOME })).toBeNull();
    const rootLinks: readonly FolderLink[] = [{ folder: '/', projectId: 'p-root' }];
    expect(
      resolveFolderLink(rootLinks, '/srv/thing', { toplevel: '/', mainCheckout: null }, { home: HOME }),
    ).toBeNull();
    // Control: an ordinary repo's ancestor link still answers.
    expect(
      resolveFolderLink([{ folder: main, projectId: P_ROOT }], path.join(main, 'apps'), checkoutAt(main), {
        home: HOME,
      }),
    ).toMatchObject({ projectId: P_ROOT, via: 'ancestor', focusPath: 'apps' });
  });

  it('headless ensureProject refuses the home folder and the filesystem root', async () => {
    const made: string[] = [];
    const store = new SessionStore(path.join(state, 'sessions.json'), base);
    const connection = {
      mock: false,
      server: 'http://127.0.0.1:1',
      client: {
        api: {
          listCodeFolderLinks: () => Promise.resolve({ links: [] }),
          createCodeProject: (body: { name: string }) => {
            made.push(body.name);
            return Promise.resolve({ id: 'p-new' });
          },
          putCodeFolderLink: () => Promise.resolve({}),
        },
      },
    } as unknown as Connection;
    const home = path.join(base, 'a-home');
    await mkdir(home, { recursive: true });
    for (const folder of [home, '/']) {
      const refused = await ensureProject(connection, store, folder, { home }).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(CliError);
      expect((refused as CliError).code).toBe(EXIT.usage);
    }
    expect(made).toEqual([]);
    // Control: an ordinary folder outside git still gets a project, headless, as before.
    const plain = path.join(base, 'plain-project');
    await mkdir(plain, { recursive: true });
    expect(await ensureProject(connection, store, plain, { home })).toEqual({ projectId: 'p-new', focusPath: null });
  });
});

function checkoutAt(top: string) {
  return { toplevel: top, mainCheckout: null };
}

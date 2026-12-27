/**
 * A session's sandbox and the agents' local trees (2026-12-02): WORKTREES_ROOT is hidden with the app's data,
 * but the session's own project's trees folder (`<WORKTREES_ROOT>/<projectId>`, where `create_worktree` makes a tree)
 * is bound back writable, and pnpm's store is the local one beside WORKTREES_ROOT (`npm_config_store_dir`, writable),
 * so installs in those trees hard-link on the same disk. Another project's trees stay hidden.
 *
 * Fails on the code before it: `sessionSandboxPaths` and the sandbox's `packageStore` do not exist, and the trees
 * folder is not writable inside. The bubblewrap checks run where it can make a namespace (else they say so); the
 * negative control (the options without the new paths) is in the same check.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppServices } from '../../core/module.ts';
import { appDataPaths, packageStoreOf, sessionSandboxPaths } from './hosting.ts';
import { sandboxArgs, sandboxTool, type SandboxOptions } from './local-sandbox.ts';

const run = promisify(execFile);
const PROJECT = '5f0b5a8e-0a3e-4c51-9d7e-7d0a3f6f1c11';
const OTHER = '9a1c4b52-6a77-4e0e-8c3a-2b1f0e6d7c22';
/** A path as one shell word (the checkout's own path may hold a space). */
const q = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

describe('the sandbox and the agents’ local trees', () => {
  let data: string;
  let services: Pick<AppServices, 'config'>;
  let project: string;
  beforeAll(async () => {
    // Outside /tmp: the sandbox has a private /tmp of its own, which would hide it with or without `hide`.
    data = await mkdtemp(path.join(process.cwd(), '.cc-sbx-trees-'));
    project = path.join(data, 'projects', 'site');
    await mkdir(project, { recursive: true });
    await mkdir(path.join(data, 'worktrees', OTHER), { recursive: true });
    services = {
      config: {
        DATABASE_URL: `sqlite:${path.join(data, 'app.db')}`,
        PROJECTS_ROOT: path.join(data, 'projects'),
        WORKTREES_ROOT: path.join(data, 'worktrees'),
        STORAGE_LOCAL_DIR: path.join(data, 'storage'),
      } as AppServices['config'],
    };
  });
  afterAll(async () => {
    await rm(data, { recursive: true, force: true });
  });

  it('names the project’s trees folder and the store beside WORKTREES_ROOT, and makes both', async () => {
    const paths = await sessionSandboxPaths(services, PROJECT);
    expect(paths.trees).toBe(path.join(data, 'worktrees', PROJECT));
    expect(paths.packageStore).toBe(path.join(data, 'pnpm-store'));
    expect(packageStoreOf(services.config)).toBe(paths.packageStore);
    expect(existsSync(paths.trees) && existsSync(paths.packageStore)).toBe(true);
    const args = sandboxArgs(project, {
      hide: appDataPaths(services as AppServices),
      writable: [paths.trees],
      packageStore: paths.packageStore,
    });
    const hidden = args.findIndex(
      (arg, index) => arg === '--tmpfs' && args[index + 1] === services.config.WORKTREES_ROOT,
    );
    const bound = args.findIndex((arg, index) => arg === '--bind' && args[index + 1] === paths.trees);
    expect(hidden).toBeGreaterThan(-1);
    expect(bound).toBeGreaterThan(hidden);
    const store = args.findIndex((arg, index) => arg === '--setenv' && args[index + 1] === 'npm_config_store_dir');
    expect(args[store + 2]).toBe(paths.packageStore);
  });

  it('in bubblewrap: the trees folder and the store are writable, another project’s trees stay hidden', async () => {
    const tool = await sandboxTool();
    if (tool === null) {
      console.warn('bubblewrap cannot make a namespace here: the namespace checks did not run');
      return;
    }
    const paths = await sessionSandboxPaths(services, PROJECT);
    const hide = appDataPaths(services as AppServices);
    const inside = (command: string, options: SandboxOptions) =>
      run(tool, [...sandboxArgs(project, options), '--chdir', project, '--', '/bin/sh', '-c', command]);
    const tree = path.join(paths.trees, 'agent_fix');
    const now = await inside(
      [
        `mkdir -p ${q(tree)} && echo made > ${q(path.join(tree, 'out.txt'))} && echo TREE-OK`,
        `echo "$npm_config_store_dir"`,
        `touch "$npm_config_store_dir/probe" && echo STORE-OK`,
        `ls ${q(path.join(services.config.WORKTREES_ROOT, OTHER))} 2>&1 >/dev/null && echo OTHER-SEEN || echo OTHER-HIDDEN`,
        `touch ${q(path.join(services.config.WORKTREES_ROOT, OTHER, 'x'))} 2>/dev/null && echo OTHER-WRITTEN || true`,
      ].join('; '),
      { hide, writable: [paths.trees], packageStore: paths.packageStore },
    );
    expect(now.stdout).toContain('TREE-OK');
    expect(now.stdout).toContain(paths.packageStore);
    expect(now.stdout).toContain('STORE-OK');
    expect(await readFile(path.join(tree, 'out.txt'), 'utf8')).toBe('made\n');
    expect(existsSync(path.join(paths.packageStore, 'probe'))).toBe(true);
    expect(now.stdout).toContain('OTHER-HIDDEN');
    expect(existsSync(path.join(services.config.WORKTREES_ROOT, OTHER, 'x'))).toBe(false);
    // The negative control: the sandbox as it was (the app's data hidden, nothing bound back): a tree made there lands
    // in the hidden folder's empty tmpfs and is gone with the command, never on the disk.
    await inside(`mkdir -p ${q(path.join(paths.trees, 'agent_old'))} 2>/dev/null; true`, { hide });
    expect(existsSync(path.join(paths.trees, 'agent_old'))).toBe(false);
  });
});

/**
 * A worker's (or a lane chat's) tree is lent the project's installed dependencies (../lanes/snapshot-trees.ts ›
 * `lendDependencies`: links into the project's `node_modules`), and its commands run in the session's sandbox with
 * the projects root hidden. Found 2026-12-14 (one room): "worker worktrees get only a partial node_modules (no
 * .bin, typescript or vitest), and a symlink to the project's install does not resolve there either": on the hub the
 * tree was lent everything, but inside the sandbox every link pointed into the hidden project folder, so only the real
 * folders (a scope's folder, a workspace package rebased into the tree) were left.
 *
 * Now the sandbox binds the folders a tree's lent links point into back in, read-only: the tree's `node_modules/.bin`,
 * a dependency and a nested package's own `node_modules` resolve; the project's own files stay hidden, and nothing is
 * written into the project's install; its Vite and Vitest caches are its own, writable. The bubblewrap checks run where it can make a namespace (else they say so).
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lendDependencies, lentSources } from '../lanes/snapshot-trees.ts';
import { sandboxArgs, sandboxTool } from './local-sandbox.ts';

const run = promisify(execFile);
const PROJECT = '5f0b5a8e-0a3e-4c51-9d7e-7d0a3f6f1c11';

describe('a lent tree in the session sandbox', () => {
  let data: string;
  let project: string;
  let trees: string;
  let tree: string;
  beforeAll(async () => {
    // Outside /tmp: the sandbox has a private /tmp of its own, which would hide it with or without `hide`.
    data = await mkdtemp(path.join(process.cwd(), '.cc-sbx-lent-'));
    project = path.join(data, 'projects', 'site');
    trees = path.join(data, 'worktrees', PROJECT);
    tree = path.join(trees, 'session_worker-1');
    // The project's install: a dependency, a tool in .bin, a workspace package linked in (as pnpm does), and a
    // nested package's own node_modules.
    await mkdir(path.join(project, 'node_modules', 'dep'), { recursive: true });
    await writeFile(path.join(project, 'node_modules', 'dep', 'index.js'), 'DEP-OK\n');
    await mkdir(path.join(project, 'node_modules', '.bin'), { recursive: true });
    await writeFile(path.join(project, 'node_modules', '.bin', 'tool'), '#!/bin/sh\necho TOOL-OK\n');
    await chmod(path.join(project, 'node_modules', '.bin', 'tool'), 0o755);
    await mkdir(path.join(project, 'pkg'), { recursive: true });
    await mkdir(path.join(project, 'node_modules', '@ws'), { recursive: true });
    await symlink(path.join('..', '..', 'pkg'), path.join(project, 'node_modules', '@ws', 'pkg'), 'dir');
    await mkdir(path.join(project, 'packages', 'a', 'node_modules', 'x'), { recursive: true });
    await writeFile(path.join(project, 'packages', 'a', 'node_modules', 'x', 'index.js'), 'NESTED-OK\n');
    await writeFile(path.join(project, 'secret.txt'), 'PROJECT-FILE\n');
    // Vite's cache inside the install (vitest.config.ts › cacheDir): a tree writes its own, never the project's.
    await mkdir(path.join(project, 'node_modules', '.vite', 'lane-main'), { recursive: true });
    // The worker's tree: a checkout (its package folders, no installed dependencies), then lent as a lane's is.
    await mkdir(path.join(tree, 'pkg'), { recursive: true });
    await mkdir(path.join(tree, 'packages', 'a'), { recursive: true });
    await writeFile(path.join(tree, 'pkg', 'index.js'), 'TREE-PKG\n');
    expect(await lendDependencies(project, tree)).not.toEqual([]);
  });
  afterAll(async () => {
    await rm(data, { recursive: true, force: true });
  });

  it('names the outside folders its lent links point into: the project’s node_modules, root and nested', async () => {
    const real = (dir: string) => realpath(dir);
    expect([...lentSources(tree)].sort()).toEqual(
      [
        await real(path.join(project, 'node_modules')),
        await real(path.join(project, 'packages', 'a', 'node_modules')),
      ].sort(),
    );
    // Nothing for a tree with no lent links (the project's own folder: its node_modules is its own).
    expect(lentSources(project)).toEqual([]);
  });

  it('in bubblewrap: .bin, a dependency and a nested package resolve; the project stays hidden and unwritten', async () => {
    const tool = await sandboxTool();
    if (tool === null) {
      console.warn('bubblewrap cannot make a namespace here: the namespace checks did not run');
      return;
    }
    // As a session's sandbox has it (./hosting.ts › appDataPaths, sessionSandboxPaths): the projects and worktrees
    // roots hidden, the project's trees folder writable, the worker's tree as the root.
    const hide = [path.join(data, 'projects'), path.join(data, 'worktrees')];
    const inside = (command: string) =>
      run(tool, [...sandboxArgs(tree, { hide, writable: [trees] }), '--chdir', tree, '--', '/bin/sh', '-c', command]);
    const seen = await inside(
      [
        'cat node_modules/dep/index.js 2>&1 || echo DEP-MISSING',
        'node_modules/.bin/tool 2>&1 || echo TOOL-MISSING',
        'cat packages/a/node_modules/x/index.js 2>&1 || echo NESTED-MISSING',
        'cat node_modules/@ws/pkg/index.js 2>&1 || echo WS-MISSING',
        `cat ${path.join(project, 'secret.txt')} 2>/dev/null || echo PROJECT-HIDDEN`,
        'touch node_modules/dep/written 2>/dev/null && echo INSTALL-WRITTEN || echo INSTALL-READ-ONLY',
        'mkdir -p node_modules/.vite/vitest 2>/dev/null && touch node_modules/.vite/vitest/results.json && echo CACHE-OWN || echo CACHE-READ-ONLY',
      ].join('; '),
    );
    expect(seen.stdout.split('\n').filter((line) => line !== '')).toEqual([
      'DEP-OK',
      'TOOL-OK',
      'NESTED-OK',
      // The workspace package is the tree's own, never the project's.
      'TREE-PKG',
      'PROJECT-HIDDEN',
      'INSTALL-READ-ONLY',
      'CACHE-OWN',
    ]);
    expect(existsSync(path.join(tree, 'node_modules', '.vite', 'vitest', 'results.json'))).toBe(true);
    expect(existsSync(path.join(project, 'node_modules', '.vite', 'vitest'))).toBe(false);
  });
});

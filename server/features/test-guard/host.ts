/**
 * Test protection's world on this app (round two, lane TESTS; A5.45): the real `TestGuardPorts` over the session's
 * project (its folder is the session's worktree, where its tools and commands write).
 *
 *  - `treeNow`: a checkpoint commit of the folder as it is (its own index: the folder and its index are untouched;
 *    untracked files included, ignored ones not), as tests-first and the background test runs take them.
 *  - `readAt`: `git cat-file` of one path in a commit, through the project's git runner (its sandbox on a server).
 *  - `testGlobs`: the runner config at the project's root, read once per wiring (`runnerTestGlobs`).
 */
import { RUNNER_GLOB_FILES, runnerTestGlobs } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import type { OpenProject } from '../code/workspace.ts';
import { worktreeWorkspace } from '../done-definitions/runner.ts';
import { gitRunnerOf } from '../lanes/tool-ports.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { sessionProject, treeNow } from '../tests-first/ports.ts';
import type { TestGuardPorts } from './service.ts';

const SHA = /^[0-9a-f]{7,64}$/;

/** `path` root-relative and inside the tree, or null (nothing outside it is read). */
function inside(path: string): string | null {
  const unified = path.replaceAll('\\', '/').trim();
  if (unified === '' || unified.startsWith('/') || /^[A-Za-z]:/.test(unified)) return null;
  const parts = unified.split('/').filter((part) => part !== '' && part !== '.');
  return parts.length === 0 || parts.includes('..') ? null : parts.join('/');
}

export function sessionTestGuardPorts(services: AppServices, principal: Principal): TestGuardPorts {
  const projects = new Map<string, Promise<OpenProject>>();
  const open = (sessionId: string): Promise<OpenProject> => {
    let found = projects.get(sessionId);
    if (found === undefined) {
      found = sessionProject(services, principal, sessionId);
      found.catch(() => projects.delete(sessionId));
      projects.set(sessionId, found);
    }
    return found;
  };
  const globs = new Map<string, Promise<readonly string[]>>();
  const signal = new AbortController().signal;
  return {
    async treeNow(sessionId) {
      return treeNow(services, await open(sessionId), 'test protection: the turn’s start');
    },
    async readAt(sessionId, commit, path) {
      const file = inside(path);
      if (file === null || !SHA.test(commit)) return null;
      const project = await open(sessionId);
      const git = await gitRunnerOf(services, project);
      const result = await git.run(project.dir, ['cat-file', '-p', `${commit}:${file}`]);
      return result.code === 0 ? result.stdout : null;
    },
    async readNow(sessionId, path) {
      const file = inside(path);
      if (file === null) return null;
      const project = await open(sessionId);
      return worktreeWorkspace(project.dir)
        .read(file, signal)
        .catch(() => null);
    },
    async changedFiles(sessionId, from, to) {
      const project = await open(sessionId);
      const git = await laneWorkspacesOf(services).git(project, null);
      const dataFolder = `${services.config.PROJECT_FOLDER}/`;
      return (await git.changedFiles(from, to)).filter((path) => !path.startsWith(dataFolder));
    },
    testGlobs(sessionId) {
      let found = globs.get(sessionId);
      if (found === undefined) {
        found = (async () => {
          const project = await open(sessionId);
          const tree = worktreeWorkspace(project.dir);
          const files: Record<string, string> = {};
          for (const file of RUNNER_GLOB_FILES) {
            const text = await tree.read(file, signal).catch(() => null);
            if (text !== null) files[file] = text;
          }
          return runnerTestGlobs(files);
        })();
        globs.set(sessionId, found);
      }
      return found;
    },
    now: () => services.now(),
  };
}

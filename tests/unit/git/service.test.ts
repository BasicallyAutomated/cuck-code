/**
 * CuckGitService (A2.20, A2.30) against real git: lane worktrees; commits with the provenance trailers in a fixed
 * order and the person as co-author; never straight to `main`; the project's pre-commit hook and the secret scan run
 * first and a refusal leaves the index as it was; checkpoints through the CheckpointPort land under a hidden ref and
 * never in the history; blame reads a line's session back; `main` moves only with a passed gate for that commit.
 */
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inProcessToolHost } from '../../../packages/agent-runtime/src/tool-host.ts';
import { createNodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import { checkpointPort } from '../../../server/features/git/checkpoint-port.ts';
import { GitServiceError } from '../../../server/features/git/errors.ts';
import { parseTrailers } from '../../../server/features/git/trailers.ts';
import { cleanupRepos, git, LEDGER, makeRepo, PERSON } from './repo.ts';

afterEach(cleanupRepos);

const TRAILERS = { 'Cuck-Lane': 'lane-1', 'Cuck-Model': 'model-x', 'Cuck-Session': 'sess-1', 'Cuck-Reviewer': 'allow' };

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof GitServiceError) return error.code;
    throw error;
  }
  return 'ok';
}

describe('CuckGitService', () => {
  it('commits on a lane with the trailers in a fixed order and the person as co-author', async () => {
    const repo = await makeRepo();
    const service = repo.service();
    const lane = await service.addWorktree({ branch: 'lane/one', base: 'main', ledger: LEDGER });
    await writeFile(path.join(lane.path, 'src/a.ts'), 'export const a = 2;\n');
    const { sha } = await service.commit({
      worktree: lane.path,
      message: 'feat(a): two',
      paths: null,
      trailers: TRAILERS,
    });

    const message = git(lane.path, 'show', '-s', '--format=%B', sha);
    expect(message.trim().split('\n').slice(-5)).toEqual([
      'Cuck-Session: sess-1',
      'Cuck-Model: model-x',
      'Cuck-Reviewer: allow',
      'Cuck-Lane: lane-1',
      `Co-authored-by: ${PERSON.name} <${PERSON.email}>`,
    ]);
    expect(parseTrailers(message).get('Cuck-Session')).toEqual(['sess-1']);
    expect(git(lane.path, 'show', '-s', '--format=%an <%ae>', sha).trim()).toBe('Agent <agent@cuck.invalid>');
    // The repository's own tree and `main` are untouched.
    expect(git(repo.root, 'rev-parse', 'main').trim()).not.toBe(sha);
    expect(await readFile(path.join(repo.root, 'src/a.ts'), 'utf8')).toBe('export const a = 1;\n');
    expect(await service.aheadBehind('lane/one', 'main')).toEqual({ ahead: 1, behind: 0 });
  });

  it('never commits straight to main, and refuses a lane named main or a bad message', async () => {
    const repo = await makeRepo();
    const service = repo.service();
    await writeFile(path.join(repo.root, 'src/a.ts'), 'export const a = 3;\n');
    expect(await codeOf(service.commit({ worktree: repo.root, message: 'fix: x', paths: null, trailers: {} }))).toBe(
      'protected_branch',
    );
    expect(await codeOf(service.addWorktree({ branch: 'main', base: 'main', ledger: LEDGER }))).toBe(
      'protected_branch',
    );
    const lane = await service.addWorktree({ branch: 'lane/two', base: 'main', ledger: LEDGER });
    expect(await codeOf(service.commit({ worktree: lane.path, message: 'did stuff', paths: null, trailers: {} }))).toBe(
      'invalid_message',
    );
    expect(await codeOf(service.commit({ worktree: lane.path, message: 'fix: x', paths: null, trailers: {} }))).toBe(
      'nothing_to_commit',
    );
    expect(await codeOf(service.commit({ worktree: '/nowhere', message: 'fix: x', paths: null, trailers: {} }))).toBe(
      'not_a_worktree',
    );
  });

  it('runs the project’s pre-commit hook first; a refusing hook commits nothing and restores the index', async () => {
    const repo = await makeRepo();
    const hooks = path.join(repo.root, '.git', 'hooks');
    await mkdir(hooks, { recursive: true });
    const service = repo.service();
    const lane = await service.addWorktree({ branch: 'lane/hook', base: 'main', ledger: LEDGER });
    await writeFile(path.join(hooks, 'pre-commit'), '#!/bin/sh\necho "hook says no" >&2\nexit 1\n');
    await chmod(path.join(hooks, 'pre-commit'), 0o755);
    await writeFile(path.join(lane.path, 'new.txt'), 'x\n');
    const before = git(lane.path, 'rev-parse', 'HEAD').trim();
    try {
      await service.commit({ worktree: lane.path, message: 'feat: new', paths: null, trailers: {} });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(GitServiceError);
      expect((error as GitServiceError).code).toBe('hook_failed');
      expect((error as GitServiceError).details.output).toContain('hook says no');
    }
    expect(git(lane.path, 'rev-parse', 'HEAD').trim()).toBe(before);
    expect(git(lane.path, 'diff', '--cached', '--name-only')).toBe('');

    // A passing hook ran before the commit (its marker is in the commit: it ran first, then git committed).
    await writeFile(path.join(hooks, 'pre-commit'), '#!/bin/sh\necho ran > hook-ran.txt\ngit add hook-ran.txt\n');
    const { sha } = await service.commit({ worktree: lane.path, message: 'feat: new', paths: null, trailers: {} });
    expect(git(lane.path, 'show', '--name-only', '--format=', sha).trim().split('\n').sort()).toEqual([
      'hook-ran.txt',
      'new.txt',
    ]);
    // With hooks off, the hook does not run.
    const quiet = repo.service({ runHooks: false });
    await writeFile(path.join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n');
    await writeFile(path.join(lane.path, 'more.txt'), 'y\n');
    await expect(
      quiet.commit({ worktree: lane.path, message: 'feat: more', paths: null, trailers: {} }),
    ).resolves.toBeDefined();
  });

  it('refuses a commit that adds a secret, names where, and leaves the index as it was', async () => {
    const repo = await makeRepo();
    const service = repo.service();
    const lane = await service.addWorktree({ branch: 'lane/secret', base: 'main', ledger: LEDGER });
    // An AWS access key id's shape, built from parts so this file never holds one.
    const key = ['AK', 'IA', 'Q7W2', 'E4R6', 'T8Y0', 'U2I4'].join('');
    await writeFile(path.join(lane.path, 'config.ts'), `export const region = 'x';\nexport const key = '${key}';\n`);
    const before = git(lane.path, 'rev-parse', 'HEAD').trim();
    try {
      await service.commit({ worktree: lane.path, message: 'feat: config', paths: null, trailers: {} });
      expect.unreachable();
    } catch (error) {
      expect((error as GitServiceError).code).toBe('secret_found');
      expect((error as GitServiceError).details.findings).toEqual([
        { file: 'config.ts', line: 2, rule: 'aws-access-key' },
      ]);
    }
    expect(git(lane.path, 'rev-parse', 'HEAD').trim()).toBe(before);
    expect(git(lane.path, 'diff', '--cached', '--name-only')).toBe('');
    // An .env file is refused by its name alone; the same change without the secret commits.
    await writeFile(path.join(lane.path, 'config.ts'), "export const region = 'x';\n");
    await writeFile(path.join(lane.path, '.env'), 'NAME=value\n');
    expect(await codeOf(service.commit({ worktree: lane.path, message: 'feat: c', paths: null, trailers: {} }))).toBe(
      'secret_found',
    );
    await expect(
      service.commit({ worktree: lane.path, message: 'feat: c', paths: ['config.ts'], trailers: {} }),
    ).resolves.toBeDefined();
  });

  it('keeps checkpoints under a hidden ref through the CheckpointPort, never in git log', async () => {
    const repo = await makeRepo();
    const host = await createNodeToolHost({
      root: repo.root,
      checkpoints: { sessionId: 'sess-9' },
      pty: null,
      permissions: { mode: 'acceptEdits' },
    });
    const port = checkpointPort(inProcessToolHost(host), 'sess-9');
    await writeFile(path.join(repo.root, 'src/a.ts'), 'export const a = 5;\n');
    const ref = await port.create({ sessionId: 'sess-9', label: 'before risky', paths: ['src/a.ts'] });
    expect(ref).toMatchObject({ checkpointId: 'sess-9/1', sessionId: 'sess-9', files: ['src/a.ts'] });
    expect(git(repo.root, 'for-each-ref', '--format=%(refname)', 'refs/cuck').trim()).toBe(
      'refs/cuck/checkpoints/sess-9/1',
    );
    expect(git(repo.root, 'log', '--branches', '--tags', '--remotes', '--format=%s').includes('checkpoint')).toBe(
      false,
    );
    expect(git(repo.root, 'log', '--format=%s').trim()).toBe('chore: first');
    await writeFile(path.join(repo.root, 'src/a.ts'), 'export const a = 6;\n');
    expect(await port.restore(ref.checkpointId)).toEqual({ restored: ['src/a.ts'], deleted: [] });
    expect(await readFile(path.join(repo.root, 'src/a.ts'), 'utf8')).toBe('export const a = 5;\n');
    expect((await port.list('sess-9')).map((entry) => entry.label)).toEqual(['before risky']);
    await expect(port.list('someone-else')).rejects.toThrow(/only its own/);
    await host.dispose();
  });

  it('blames a line back to the session that wrote it (A2.30)', async () => {
    const repo = await makeRepo();
    const service = repo.service();
    const lane = await service.addWorktree({ branch: 'lane/blame', base: 'main', ledger: LEDGER });
    await writeFile(path.join(lane.path, 'src/a.ts'), 'export const a = 1;\nexport const b = 2;\n');
    const { sha } = await service.commit({ worktree: lane.path, message: 'feat: b', paths: null, trailers: TRAILERS });
    const line2 = await service.blame(lane.path, 'src/a.ts', 2);
    expect(line2.sha).toBe(sha);
    expect(line2.provenance).toMatchObject({ sessionId: 'sess-1', model: 'model-x', laneId: 'lane-1' });
    expect(line2.provenance.coAuthors).toEqual([PERSON]);
    const line1 = await service.blame(lane.path, 'src/a.ts', 1);
    expect(line1.provenance.sessionId).toBeNull();
  });

  it('moves main only to a commit whose gate passed, and only from the commit it was tested on', async () => {
    const repo = await makeRepo();
    const service = repo.service();
    const lane = await service.addWorktree({ branch: 'lane/m', base: 'main', ledger: LEDGER });
    await writeFile(path.join(lane.path, 'b.txt'), 'b\n');
    await service.commit({ worktree: lane.path, message: 'feat: b', paths: null, trailers: {} });
    const main = git(repo.root, 'rev-parse', 'main').trim();
    const merged = await service.prepareMerge('main', 'lane/m', 'chore: merge lane/m');
    expect(git(repo.root, 'rev-parse', 'main').trim()).toBe(main);
    expect(
      await codeOf(service.advanceAfterGate('main', merged.sha, main, { status: 'passed', testedSha: main })),
    ).toBe('protected_branch');
    expect(
      await codeOf(
        service.advanceAfterGate('main', merged.sha, 'f'.repeat(40), { status: 'passed', testedSha: merged.sha }),
      ),
    ).toBe('stale');
    await service.advanceAfterGate('main', merged.sha, main, { status: 'passed', testedSha: merged.sha });
    expect(git(repo.root, 'rev-parse', 'main').trim()).toBe(merged.sha);
    // The person's tree on main was fast-forwarded with it, not left behind its branch.
    expect(await readFile(path.join(repo.root, 'b.txt'), 'utf8')).toBe('b\n');
    expect(git(repo.root, 'status', '--porcelain')).toBe('');
  });

  it('reports a conflicting merge with its files and moves nothing', async () => {
    const repo = await makeRepo();
    const service = repo.service();
    const lane = await service.addWorktree({ branch: 'lane/c', base: 'main', ledger: LEDGER });
    await writeFile(path.join(lane.path, 'src/a.ts'), 'export const a = 100;\n');
    await service.commit({ worktree: lane.path, message: 'feat: lane', paths: null, trailers: {} });
    const other = await service.addWorktree({ branch: 'lane/d', base: 'main', ledger: LEDGER });
    await writeFile(path.join(other.path, 'src/a.ts'), 'export const a = 200;\n');
    await service.commit({ worktree: other.path, message: 'feat: other', paths: null, trailers: {} });
    const merged = await service.prepareMerge('main', 'lane/d', 'chore: merge d');
    await service.advanceAfterGate('main', merged.sha, git(repo.root, 'rev-parse', 'main').trim(), {
      status: 'passed',
      testedSha: merged.sha,
    });
    try {
      await service.prepareMerge('main', 'lane/c', 'chore: merge c');
      expect.unreachable();
    } catch (error) {
      expect((error as GitServiceError).code).toBe('conflict');
      expect((error as GitServiceError).details.files).toEqual(['src/a.ts']);
    }
    expect(git(repo.root, 'rev-parse', 'main').trim()).toBe(merged.sha);
    expect((await service.listWorktrees()).map((tree) => tree.branch).sort()).toEqual(['lane/c', 'lane/d', 'main']);
  });
});

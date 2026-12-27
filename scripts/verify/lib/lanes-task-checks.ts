/**
 * verify-lanes' task-branch checks (A2b.10; DESIGN § Lanes, § Git as a service), against real git in a temp folder:
 *
 *   taskBranch     each task gets its own branch, lane and tree; opening it again answers the same one; its review
 *                  lists the commits (with the writing session) and the changed files with their patch; main stays
 *   pushRefusals   a push without an explicit remote or a credential is refused, and so is an unknown remote, a
 *                  private-infrastructure one (an address, an internal name, a name that resolves privately), a URL
 *                  with a password in it, plain http and `main`
 *   plantedSecret  a real push over smart HTTP with a planted credential: it lands, and the value never reaches the
 *                  answer (the transcript) or the log, even though the server echoes it back through git
 */
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Secret } from '../../../server/core/secrets/index.ts';
import {
  BranchPush,
  PushRefusal,
  type PushDeps,
  type PushRemotePolicy,
  type PushRequest,
  type PushResult,
} from '../../../server/features/git/push.ts';
import { CuckGitService } from '../../../server/features/git/service.ts';
import type { CuckLane } from '../../../server/features/lanes/store.ts';
import { TaskBranches, type TaskRef } from '../../../server/features/sessions/task-branches.ts';
import { startGitHttpServer } from './git-http-server.ts';
import { CheckFailed } from './lanes-checks.ts';
import { git, makeWorld, PROJECT, REAL, type Implementations, type World } from './lanes-fixture.ts';

function must(condition: boolean, message: string): asserts condition {
  if (!condition) throw new CheckFailed(message);
}

interface TaskImpl extends Implementations {
  readonly Branches: typeof TaskBranches;
}

const TASK_REAL: TaskImpl = { ...REAL, Branches: TaskBranches };

async function withWorld(impl: TaskImpl, run: (world: World, branches: TaskBranches) => Promise<void>): Promise<void> {
  const world = await makeWorld(impl);
  try {
    await run(world, new impl.Branches({ lanes: world.lanes, store: world.store }));
  } finally {
    await world.dispose();
  }
}

const task = (taskId: string, title: string, session: string): TaskRef => ({
  projectId: PROJECT,
  taskId,
  title,
  session: { id: session, name: `${session}-agent` },
});

/** 1. A task gets its own branch and lane; its review is what that branch changed. */
export async function taskBranch(impl: TaskImpl = TASK_REAL): Promise<void> {
  await withWorld(impl, async (world, branches) => {
    const main = git(world.root, 'rev-parse', 'main').trim();
    const one = await branches.open(task('t-101', 'Fix the add function!', 'sa'));
    const two = await branches.open(task('t-202', 'Louder words', 'sb'));
    must(one.branch === 'task/t-101/fix-the-add-function', `the branch is ${one.branch}`);
    must(one.branch !== two.branch && one.tree.path !== two.tree.path, 'two tasks share a branch or a tree');
    must(
      (await branches.open(task('t-101', 'Renamed later', 'sa'))).id === one.id,
      'opening a task again made a new lane',
    );
    await writeFile(path.join(one.tree.path, 'src/math.mjs'), 'export const add = (a, b) => b + a;\n');
    await world.git.commit({
      worktree: one.tree.path,
      message: 'refactor(math): swap',
      paths: null,
      trailers: { 'Cuck-Session': 'sa' },
    });
    const review = await branches.review(PROJECT, 't-101');
    must(review.branch === one.branch && review.mergeBase === main, 'the review is not of the task’s branch on main');
    must(
      review.commits.length === 1 && review.commits[0]?.subject === 'refactor(math): swap',
      'the review lists the wrong commits',
    );
    must(review.commits[0].sessionId === 'sa', 'the review does not name the session that wrote the commit');
    const file = review.files[0];
    must(
      review.files.length === 1 && file?.path === 'src/math.mjs' && file.status === 'modified',
      'the review lists the wrong files',
    );
    must(
      file.additions === 1 && file.deletions === 1 && file.patch.includes('+export const add = (a, b) => b + a;'),
      'the file has no patch',
    );
    must(review.ahead === 1 && review.behind === 0, `ahead/behind ${String(review.ahead)}/${String(review.behind)}`);
    must((await branches.review(PROJECT, 't-202')).commits.length === 0, 'the other task sees this task’s commit');
    must(git(world.root, 'rev-parse', 'main').trim() === main, 'main moved');
  });
}

const ALLOWED = 'https://git.example.test/team/app.git';
const PUBLIC = ['93', '184', '215', '14'].join('.');
const PRIVATE_REMOTES = [
  `https://${['192', '168', '1', '10'].join('.')}/x.git`,
  'https://git.internal/x.git',
  'https://ci.example.test/x.git',
];

async function refusal(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof PushRefusal) return error.code;
    throw error;
  }
  return 'pushed';
}

/**
 * 2. No explicit remote, no credential, an unknown or private remote: refused before anything is sent. The secret
 * store answers no secret at all, so a push that got past the checks stops at `unknown_credential`, never on the
 * network: a weakened check shows as the wrong code.
 */
export async function pushRefusals(impl: TaskImpl = TASK_REAL): Promise<void> {
  await withWorld(impl, async (world, branches) => {
    await branches.open(task('t-1', 'Push me', 'sa'));
    const policy: PushRemotePolicy = {
      allowed: [ALLOWED, ...PRIVATE_REMOTES, 'http://git.example.test/plain.git', 'https://u:p@git.example.test/x.git'],
      resolve: (host) =>
        Promise.resolve([
          { address: host === 'ci.example.test' ? ['10', '0', '0', '5'].join('.') : PUBLIC, family: 4 },
        ]),
    };
    const deps: PushDeps = { policy, secret: () => Promise.resolve(null) };
    const credential = { secret: 'PUSH_TOKEN' };
    const push = (remote: string | null, cred: PushRequest['credential'] = credential) =>
      refusal(() => branches.push(PROJECT, 't-1', { remote, credential: cred }, deps));
    const cases: readonly (readonly [string, () => Promise<string>, string])[] = [
      ['no remote', () => push(null), 'no_remote'],
      ['an empty remote', () => push('  '), 'no_remote'],
      ['no credential', () => push(ALLOWED, null), 'no_credential'],
      ['an unknown remote', () => push('https://elsewhere.example.test/x.git'), 'unknown_remote'],
      ['plain http', () => push('http://git.example.test/plain.git'), 'invalid_remote'],
      ['a password in the URL', () => push('https://u:p@git.example.test/x.git'), 'invalid_remote'],
      ...PRIVATE_REMOTES.map(
        (remote) => [`the private remote ${remote}`, () => push(remote), 'private_remote'] as const,
      ),
      ['an allowed remote with no such secret', () => push(ALLOWED), 'unknown_credential'],
    ];
    for (const [name, run, code] of cases) {
      const got = await run();
      must(got === code, `${name}: answered ${got}, not ${code}`);
    }
    const main = await refusal(() => world.git.push({ branch: 'main', remote: ALLOWED, credential }, deps));
    must(main === 'protected_branch', `pushing main answered ${main}`);
  });
}

/** 3. A real push with a planted credential: it lands, and the value is in neither the answer nor the log. */
export async function plantedSecret(impl: TaskImpl = TASK_REAL): Promise<void> {
  await withWorld(impl, async (world, branches) => {
    const planted = `cc-planted-${randomBytes(12).toString('hex')}`;
    const server = await startGitHttpServer(path.dirname(world.root), planted);
    try {
      const lane = await branches.open(task('t-9', 'Ship it', 'sa'));
      await writeFile(path.join(lane.tree.path, 'NOTES.md'), 'shipped\n');
      await world.git.commit({ worktree: lane.tree.path, message: 'docs: notes', paths: null, trailers: {} });
      const logs: string[] = [];
      const deps: PushDeps = {
        // Loopback is private infrastructure: allowed here only because the server is this test's own.
        policy: { allowed: [server.url], allowHttp: true, allowPrivate: true },
        secret: (name) => Promise.resolve(name === 'PUSH_TOKEN' ? new Secret(planted) : null),
        log: (line) => logs.push(line),
      };
      const credential = { secret: 'PUSH_TOKEN', username: 'ci' };
      const result = await branches.push(PROJECT, 't-9', { remote: server.url, credential }, deps);
      must(server.seen.includes(planted), 'the credential never reached the server');
      const landed = git(server.bare, 'rev-parse', `refs/heads/${lane.branch}`).trim();
      must(landed === result.head, 'the branch did not land on the remote');
      must(
        result.output.includes('seen [secret:PUSH_TOKEN]'),
        `the server's echo is not in the answer, scrubbed:\n${result.output}`,
      );
      let failure = '';
      try {
        await branches.push(
          PROJECT,
          't-9',
          { remote: server.url, credential },
          {
            ...deps,
            secret: () => Promise.resolve(new Secret(`${planted}-wrong`)),
          },
        );
      } catch (error) {
        failure = error instanceof PushRefusal ? `${error.code} ${error.message} ${error.output}` : String(error);
      }
      must(failure.startsWith('push_failed'), `a wrong credential answered ${failure}`);
      const texts = [
        ['the answer', JSON.stringify(result)],
        ['the refusal', failure],
        ['the log', logs.join('\n')],
      ] as const;
      for (const [where, text] of texts) {
        for (const form of [planted, Buffer.from(`ci:${planted}`).toString('base64'), encodeURIComponent(planted)]) {
          must(!text.includes(form), `the credential reached ${where}`);
        }
      }
      must(
        logs.length === 2 && logs.every((line) => line.includes('[secret:PUSH_TOKEN]')),
        'the log does not name the secret',
      );
    } finally {
      await server.close();
    }
  });
}

/** Tasks share one lane: a task with no branch of its own gets the first task's. */
class SharedTaskBranches extends TaskBranches {
  override async laneOf(projectId: string, taskId: string): Promise<CuckLane | null> {
    return (await super.laneOf(projectId, taskId)) ?? (await super.laneOf(projectId, 't-101'));
  }
}

/** A missing remote or credential falls back to a default (the first allowed remote, a well-known secret name). */
class DefaultRemoteGit extends CuckGitService {
  override push(request: PushRequest, deps: PushDeps): Promise<PushResult> {
    const remote =
      request.remote === null || request.remote.trim() === '' ? (deps.policy.allowed[0] ?? null) : request.remote;
    return super.push({ ...request, remote, credential: request.credential ?? { secret: 'GIT_TOKEN' } }, deps);
  }
}

/** Private infrastructure allowed. */
class PrivateRemotesGit extends CuckGitService {
  override push(request: PushRequest, deps: PushDeps): Promise<PushResult> {
    return super.push(request, { ...deps, policy: { ...deps.policy, allowPrivate: true } });
  }
}

/** git's output returned as it came. */
class LeakyPush extends BranchPush {
  protected override scrub(text: string): string {
    return text;
  }
}

class LeakyGit extends CuckGitService {
  protected override pusher(): BranchPush {
    return new LeakyPush(super.pusher().ops);
  }
}

export const TASK_CHECKS: Readonly<Record<string, () => Promise<void>>> = {
  taskBranch: () => taskBranch(),
  pushRefusals: () => pushRefusals(),
  plantedSecret: () => plantedSecret(),
};

export const TASK_MUTANTS: readonly {
  readonly name: string;
  readonly check: string;
  readonly run: () => Promise<void>;
}[] = [
  {
    name: 'tasks share one branch',
    check: 'taskBranch',
    run: () => taskBranch({ ...TASK_REAL, Branches: SharedTaskBranches }),
  },
  {
    name: 'a default remote and credential',
    check: 'pushRefusals',
    run: () => pushRefusals({ ...TASK_REAL, Git: DefaultRemoteGit }),
  },
  {
    name: 'private remotes allowed',
    check: 'pushRefusals',
    run: () => pushRefusals({ ...TASK_REAL, Git: PrivateRemotesGit }),
  },
  { name: 'git output unscrubbed', check: 'plantedSecret', run: () => plantedSecret({ ...TASK_REAL, Git: LeakyGit }) },
];

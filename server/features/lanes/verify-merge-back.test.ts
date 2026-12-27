/**
 * Proof of merge back (2026-11-29: a session's lane), through the
 * REAL server (its SQLite database, routes, sessions, lanes, merge queue and integrator) and REAL git, this app's agent
 * on a scripted model with the real local tool host, and Claude Code as the stand-in binary:
 *
 *   M1  CORE + WAITING: A works in the folder, B in the lane it asked for. B's committed work is marked ready (Merge
 *       back) while A's uncommitted files sit in the folder, one of them a file the merge brings: the lane WAITS, says
 *       why (that file, A's title), and main does not move; A's files are untouched. A commits, A's turn ends: the lane goes through the project's gate (its test command,
 *       on the merged commit) and merges; main is the merge, the folder's files are its files (clean, at main), and
 *       A's work is in it. B is told it merged and works in the folder again; A is told main moved; the room hears it.
 *   M2  CONFLICT: the lane and main change the same line: the lane comes back `conflict` naming the file, main does
 *       not move, and B's next turn is told the file
 *   M3  RED GATE: the project's test command fails: `failed` with what it said, and main never moves
 *   M4  COMPARE-AND-SWAP: main moves (a commit nobody's tree holds) while the gate runs: the merge is not landed on
 *       the old main; the lane is merged onto the new one, and the commit made meanwhile is kept
 *   M5  THE TOOL ON CLAUDE CODE: a Claude Code session in a lane calls `mark_lane_ready` through its lent tools, and
 *       the lane merges
 *
 * Negative controls (each fails its own check): the compare-and-swap skipped (M4: the commit made meanwhile is lost),
 * the dirty-folder check skipped (M1: main moves under A's uncommitted file), a conflict committed as it stood (M2).
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import type {
  CodeProject,
  CodeSession,
  CursorPage,
  LaneSummary,
  RoomView,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { defaultHosting, setSessionHosting } from '../sessions/hosting.ts';
import { laneWorkspacesOf } from './workspace.ts';

const TURN_MS = 30_000;
/** Where a merge back stops on its own (the rest are on the way). */
const SETTLED = new Set(['waiting', 'conflict', 'failed', 'merged']);
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
};
const git = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', ...args], {
    env: GIT_ENV,
    encoding: 'utf8',
  }).trim();
const commitAll = (dir: string, message: string): string => {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--no-verify', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
};

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

const gates = new Map<string, { readonly promise: Promise<void>; readonly open: () => void }>();
const gateOf = (name: string) => {
  let gate = gates.get(name);
  if (gate === undefined) {
    let open = (): void => undefined;
    const promise = new Promise<void>((resolve) => {
      open = resolve;
    });
    gate = { promise, open };
    gates.set(name, gate);
  }
  return gate;
};
/** Every call the scripted model got, by the session's plan marker, as text. */
const calls: string[] = [];
const textOf = (request: ModelRequest): string =>
  [
    request.system,
    ...request.messages.flatMap((message) =>
      message.content.map((part) =>
        part.type === 'text' ? part.text : part.type === 'tool_result' ? part.content : '',
      ),
    ),
  ].join('\n');
const done = (stopReason: 'tool_use' | 'end_turn') =>
  ({
    type: 'done',
    stopReason,
    modelId: 'scripted',
    tier: 'standard',
    usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    hops: [],
  }) as const;

/** This app's agent, scripted by `PLAN: HOLD <gate>; WRITE <file>`: one tool step per call (see ../sessions proof). */
const model: ModelPort = {
  async *stream(request) {
    const all = textOf(request);
    calls.push(all);
    const at = request.messages.findLastIndex((message) =>
      message.content.some((part) => part.type === 'text' && part.text.includes('PLAN:')),
    );
    const plan = at < 0 ? '' : (/PLAN:([^\n]*)/.exec(all.slice(all.lastIndexOf('PLAN:')))?.[1] ?? '');
    const ran = request.messages
      .slice(at + 1)
      .flatMap((message) => message.content)
      .filter((part) => part.type === 'tool_result').length;
    const steps = plan
      .split(';')
      .map((step) => step.trim())
      .filter((step) => step !== '');
    for (const hold of steps.filter((step) => step.startsWith('HOLD ')))
      if (ran === 0) await gateOf(hold.slice(5)).promise;
    const next = steps.filter((step) => step.startsWith('WRITE '))[ran];
    if (next !== undefined) {
      yield {
        type: 'tool_use',
        id: `w-${String(ran)}`,
        name: 'write_file',
        input: { path: next.slice(6), content: 'x\n' },
      };
      yield done('tool_use');
      return;
    }
    yield { type: 'text.delta', text: 'Done.' };
    yield done('end_turn');
  },
};

describe('merge back: a session’s lane goes back to the project’s branch', () => {
  let world: World;
  let base = '';
  let bin = '';

  const fetchJson = async (method: string, url: string, body?: unknown) => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${world.alice.accessToken}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, json: text === '' ? null : (JSON.parse(text) as unknown) };
  };
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const answer = await fetchJson(method, url, body);
    if (answer.status !== 200)
      throw new Error(`${method} ${url}: ${String(answer.status)} ${JSON.stringify(answer.json)}`);
    return answer.json as T;
  };
  const send = (sessionId: string, content: string): Reply => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const events: StreamEvent[] = [];
    const finished = (async () => {
      const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
      });
      if (response.body === null || response.status !== 200) throw new Error(`send: ${String(response.status)}`);
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)) as StreamEvent);
          newline = buffer.indexOf('\n');
        }
      }
    })();
    return { events, done: finished };
  };
  const finish = async (reply: Reply): Promise<Reply> => {
    await Promise.race([
      reply.done,
      new Promise((_, fail) => {
        setTimeout(() => {
          fail(new Error('the reply did not end'));
        }, TURN_MS).unref();
      }),
    ]);
    return reply;
  };
  const until = async (what: string, check: () => Promise<boolean> | boolean, ms = TURN_MS): Promise<void> => {
    const end = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  const newProject = async (name: string, account: 'x' | null = null): Promise<string> => {
    const id = (await ok<CodeProject>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).id;
    if (account !== null) await ok('PUT', `/v1/ai-claude-accounts/${id}`, { accountId: world[account].id });
    return id;
  };
  const newSession = async (
    projectId: string,
    title: string,
    options: { readonly claudeCode?: boolean; readonly mode?: string } = {},
  ): Promise<string> => {
    const id = (
      await ok<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
        title,
        toolHost: 'server',
        permissionMode: options.mode ?? 'acceptEdits',
      })
    ).id;
    if (options.claudeCode === true)
      await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  const running = async (sessionId: string): Promise<boolean> =>
    (await ok<CodeSession>('GET', `/v1/code/sessions/${sessionId}`)).status === 'running';
  const folderOf = async (projectId: string): Promise<string> => {
    const principal = await localPrincipal(world.t.handle.db, new Date());
    return (await openForCode(world.t.handle.db, world.t.built.services, principal, projectId, 'read')).dir;
  };
  const laneOf = async (projectId: string, sessionId: string) => {
    const lane = await laneWorkspacesOf(world.t.built.services).laneOfSession(projectId, sessionId);
    if (lane === null) throw new Error('no lane');
    return lane;
  };
  const summaryOf = async (projectId: string, laneId: string): Promise<LaneSummary> => {
    const page = await ok<CursorPage<LaneSummary>>('GET', `/v1/code/projects/${projectId}/lanes?limit=50`);
    const found = page.data.find((lane) => lane.id === laneId);
    if (found === undefined) throw new Error('no lane summary');
    return found;
  };
  const stateOf = async (projectId: string, laneId: string) => (await summaryOf(projectId, laneId)).merge;
  /** A in the folder (its turn holds until `release`), B in the lane it asked for: their ids, B's lane and tree. */
  const twoSessions = async (
    projectId: string,
    gate: string,
    b: { readonly claudeCode?: boolean; readonly mode?: string } = {},
  ) => {
    const a = await newSession(projectId, `Alpha ${gate}`);
    const second = await newSession(projectId, `Beta ${gate}`, b);
    // B works in a lane because it was asked for one ("Work in its own lane"; 2026-11-30: never by itself).
    await ok('POST', `/v1/code/projects/${projectId}/sessions/${second}/lane`);
    const first = send(a, `PLAN: HOLD ${gate}`);
    await until('A to run', () => running(a));
    await finish(send(second, b.claudeCode === true ? 'hello' : 'PLAN:'));
    const lane = await laneOf(projectId, second);
    return {
      a,
      b: second,
      lane,
      tree: lane.tree.path,
      release: async () => {
        gateOf(gate).open();
        await finish(first);
      },
    };
  };

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'merge-back-bin-')));
    const claude = await standInBinary(bin, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off', CUCK_QUALITY_ARM: 'tierA' });
    const services = world.t.built.services;
    setSessionHosting(services, { ...defaultHosting(services), model: () => model, routeMainTurn: false });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
  }, 120_000);

  afterAll(async () => {
    for (const gate of gates.values()) gate.open();
    setSessionHosting(world.t.built.services, null);
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  it('M1: waits while the folder holds uncommitted work, then merges through the gate and the folder follows', async () => {
    const project = await newProject('Merge core');
    await ok('PATCH', `/v1/code/projects/${project}`, {
      settings: { testCommand: 'test -f beta.txt' },
    });
    const folder = await folderOf(project);
    const { a, b, lane, tree, release } = await twoSessions(project, 'm1');
    await release();
    // B's work, committed on its branch; A's files, uncommitted in the folder: alpha.txt (unrelated) and a beta.txt
    // of its own (in the way of the merge: only that holds it).
    writeFileSync(join(tree, 'beta.txt'), 'beta\n');
    commitAll(tree, 'feat: beta');
    writeFileSync(join(folder, 'alpha.txt'), 'alpha, not committed\n');
    writeFileSync(join(folder, 'beta.txt'), 'beta\n');
    const mainBefore = git(folder, 'rev-parse', 'main');

    const marked = await ok<LaneSummary>('POST', `/v1/code/projects/${project}/lanes/${lane.id}/ready`);
    expect(['ready', 'checking', 'waiting']).toContain(marked.merge.state);
    await until('the lane to settle', async () => SETTLED.has((await stateOf(project, lane.id)).state));
    expect(await stateOf(project, lane.id)).toMatchObject({
      state: 'waiting',
      reason: 'the project folder has uncommitted changes to beta.txt from "Alpha m1"',
    });
    expect(git(folder, 'rev-parse', 'main')).toBe(mainBefore);
    expect(git(folder, 'status', '--porcelain')).toBe('?? alpha.txt\n?? beta.txt');
    expect(readFileSync(join(folder, 'alpha.txt'), 'utf8')).toBe('alpha, not committed\n');

    // A commits its work and its turn ends: the lane goes through.
    const alpha = commitAll(folder, 'feat: alpha');
    await finish(send(a, 'PLAN:'));
    await until('the lane to merge', async () => (await stateOf(project, lane.id)).state === 'merged');
    const merge = (await stateOf(project, lane.id)).commit ?? '';
    expect(git(folder, 'rev-parse', 'main')).toBe(merge);
    expect(git(folder, 'rev-parse', 'HEAD')).toBe(merge);
    expect(git(folder, 'status', '--porcelain')).toBe('');
    expect(readFileSync(join(folder, 'beta.txt'), 'utf8')).toBe('beta\n');
    expect(readFileSync(join(folder, 'alpha.txt'), 'utf8')).toBe('alpha, not committed\n');
    expect(git(folder, 'merge-base', '--is-ancestor', alpha, 'main')).toBe('');

    // Told: A (main moved), the room, and B (merged), whose next turn works in the folder again.
    const aTold = calls.length;
    await finish(send(a, 'PLAN:'));
    expect(calls.slice(aTold).join('\n')).toContain(`main moved to ${merge.slice(0, 7)}`);
    const room = await ok<RoomView>('GET', `/v1/code/projects/${project}/room`);
    expect(
      room.posts.some((post) => post.text.startsWith(`Merged ${lane.branch} into main at ${merge.slice(0, 7)}`)),
    ).toBe(true);
    const bTold = calls.length;
    await finish(send(b, 'PLAN: WRITE gamma.txt'));
    const told = calls.slice(bTold).join('\n');
    expect(told).toContain(`was merged into main at ${merge.slice(0, 7)}`);
    expect(told).toContain("you work in the project's folder again");
    expect(existsSync(join(folder, 'gamma.txt'))).toBe(true);
  }, 120_000);

  it('M2: a conflict goes back to the lane, naming the file, and main does not move', async () => {
    const project = await newProject('Merge conflict');
    const folder = await folderOf(project);
    writeFileSync(join(folder, 'shared.txt'), 'line one\n');
    commitAll(folder, 'chore: shared');
    const { b, lane, tree, release } = await twoSessions(project, 'm2');
    await release();
    writeFileSync(join(tree, 'shared.txt'), 'the lane’s line\n');
    commitAll(tree, 'feat: lane side');
    writeFileSync(join(folder, 'shared.txt'), 'main’s line\n');
    const mainSide = commitAll(folder, 'feat: main side');

    await ok('POST', `/v1/code/projects/${project}/lanes/${lane.id}/ready`);
    await until('the lane to settle', async () => SETTLED.has((await stateOf(project, lane.id)).state));
    expect(await stateOf(project, lane.id)).toMatchObject({ state: 'conflict', files: ['shared.txt'] });
    expect(git(folder, 'rev-parse', 'main')).toBe(mainSide);
    expect(readFileSync(join(folder, 'shared.txt'), 'utf8')).toBe('main’s line\n');
    const before = calls.length;
    await finish(send(b, 'PLAN:'));
    const told = calls.slice(before).join('\n');
    expect(told).toContain('real conflicts');
    expect(told).toContain('shared.txt');
  }, 120_000);

  it('M3: a red gate never merges', async () => {
    const project = await newProject('Merge red');
    await ok('PATCH', `/v1/code/projects/${project}`, { settings: { testCommand: 'echo broken; exit 3' } });
    const folder = await folderOf(project);
    const { lane, tree, release } = await twoSessions(project, 'm3');
    await release();
    writeFileSync(join(tree, 'red.txt'), 'red\n');
    commitAll(tree, 'feat: red');
    const mainBefore = git(folder, 'rev-parse', 'main');
    await ok('POST', `/v1/code/projects/${project}/lanes/${lane.id}/ready`);
    await until('the gate to fail', async () => (await stateOf(project, lane.id)).state === 'failed');
    const merge = await stateOf(project, lane.id);
    expect(merge.reason).toContain('exited 3');
    expect(merge.reason).toContain('broken');
    expect(git(folder, 'rev-parse', 'main')).toBe(mainBefore);
    expect(existsSync(join(folder, 'red.txt'))).toBe(false);
  }, 120_000);

  it('M4: main moving while the gate runs is never overwritten (compare-and-swap)', async () => {
    const project = await newProject('Merge cas');
    await ok('PATCH', `/v1/code/projects/${project}`, { settings: { testCommand: 'sleep 2' } });
    const folder = await folderOf(project);
    const { lane, tree, release } = await twoSessions(project, 'm4');
    await release();
    writeFileSync(join(tree, 'cas.txt'), 'cas\n');
    commitAll(tree, 'feat: cas');
    // The folder leaves main: main is a ref no tree holds, moved only by compare-and-swap.
    git(folder, 'checkout', '-q', '-b', 'side');
    await ok('POST', `/v1/code/projects/${project}/lanes/${lane.id}/ready`);
    await until('the gate to run', async () => (await stateOf(project, lane.id)).state === 'checking');
    const meanwhile = git(
      folder,
      'commit-tree',
      git(folder, 'rev-parse', 'main^{tree}'),
      '-p',
      'main',
      '-m',
      'meanwhile',
    );
    git(folder, 'update-ref', 'refs/heads/main', meanwhile);
    await until('the lane to merge', async () => (await stateOf(project, lane.id)).state === 'merged', 60_000);
    expect(git(folder, 'merge-base', '--is-ancestor', meanwhile, 'main')).toBe('');
    expect(git(folder, 'show', 'main:cas.txt')).toBe('cas');
  }, 120_000);

  it('M5: a Claude Code session in a lane merges back with mark_lane_ready, through its lent tools', async () => {
    const project = await newProject('Merge tool', 'x');
    const folder = await folderOf(project);
    const { b, lane, tree, release } = await twoSessions(project, 'm5', { claudeCode: true, mode: 'auto' });
    await release();
    // B's lane merges itself back after a turn that leaves committed work: let the end of B's first turn (nothing
    // committed then) settle before committing, so it is the tool that sends it here.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    writeFileSync(join(tree, 'tool.txt'), 'tool\n');
    commitAll(tree, 'feat: tool');
    const reply = await finish(send(b, 'CALL mark_lane_ready {}'));
    const said = reply.events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
    expect(said).toContain('mark_lane_ready: ');
    expect(said).not.toContain('mark_lane_ready: error');
    await until('the lane to merge', async () => (await stateOf(project, lane.id)).state === 'merged');
    expect(readFileSync(join(folder, 'tool.txt'), 'utf8')).toBe('tool\n');
  }, 120_000);
});

/**
 * Proof (2026-11-29; and 2026-11-30),
 * through the REAL server (its SQLite database, routes, sessions service, lanes, merge queue and room), this app's
 * agent on a scripted model with the REAL local tool host and real git, and Claude Code as the scripted stand-in
 * binary (../engines/testing/stand-in-claude.ts), no vendor key:
 *
 *   F1  THE FOLDER BY DEFAULT (the Website's case): while A's turn runs, having written game.txt (uncommitted; a text
 *       file, so the scripted turns need no check of it) in the
 *       folder, B's first turn gets NO lane: it works in the folder, reads A's game.txt, its own file lands there; it
 *       is told who else works in the folder and how to share it, and the brief names A and its claims (B1)
 *   F2  NEGATIVE CONTROL, a lane per chat asked for (`chatLanes: true`): the same B gets a lane, and A's uncommitted
 *       game.txt is not in it (what the owner met, now only when asked)
 *   F3  ASKED FOR, IT KEEPS UP AND GOES BACK BY ITSELF on C (`openCodeSessionLane`) gives a
 *       lane that merges itself; C's file lands in its worktree; main moves meanwhile and C's next turn starts with it
 *       in the lane (told so); that turn ends with C's work committed and the lane merges by itself into main while an
 *       unrelated uncommitted file sits in the folder (left as it was); the lane's card data says merged
 *   F4  DISCARD: a lane discarded ends unmerged (its branch stays), its chat is told and works in the folder again
 *   F5  TOLD, NOT FORKED: two chats in the folder write the same file; the later one is told at its next step
 *   L3 + B2  a chat on Claude Code asked into a lane runs `claude` in its worktree and resumes there; its preamble names
 *       the other chat (Claude Code, running, in the folder) and its claim
 *   D   DELIVERY: a post another session makes in the room while B's Claude Code run works reaches B between its
 *       steps as hook context (`PostToolUse` after a Bash step), in the room's `<room_post>` envelope, once; never as
 *       a user message (not in the transcript's user lines, the message preambles or the session's saved messages)
 *
 * Negative controls: F2 against F1 (the switch is what makes a lane); with own-lane.ts's 2026-11-29 rule back, F1
 * fails (B in a lane, without game.txt); with the lane sync taken out F3 fails (main.txt not in the lane); with the
 * self-merge taken out F3 fails (the lane stays `working`); with the folder-edit note taken out F5 fails.
 */
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import type {
  CodeProject,
  CodeSession,
  CursorPage,
  LaneSummary,
  Message,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { defaultHosting, setSessionHosting } from './hosting.ts';

const TURN_MS = 30_000;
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
  git(dir, 'add', '-A', '--', '.', ':(exclude).cuckcode');
  git(dir, 'commit', '-q', '--no-verify', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
};

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

/** Gates the scripted model waits on (`HOLD <name>`), opened by the test. */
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

/** Every call the scripted model got: everything it was sent, as text. */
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

/**
 * This app's agent, scripted by the person's words `PLAN: <step>; <step>…`: `CLAIMPATH <p>` and `CLAIMMACHINE <m>` call
 * `claim`, `HOLD <gate>` waits for the test to open it, `WRITE <file>` calls `write_file` (its text: `proof of <file>`),
 * `READ <file>` calls `read_file`. One tool step per call.
 */
const model: ModelPort = {
  async *stream(request) {
    const all = textOf(request);
    calls.push(all);
    const at = request.messages.findLastIndex((message) =>
      message.content.some((part) => part.type === 'text' && part.text.includes('PLAN:')),
    );
    const plan = at < 0 ? '' : (/PLAN:([^\n]*)/.exec(all.slice(all.lastIndexOf('PLAN:')))?.[1] ?? '');
    const done = request.messages
      .slice(at + 1)
      .flatMap((message) => message.content)
      .filter((part) => part.type === 'tool_result').length;
    const steps = plan
      .split(';')
      .map((step) => step.trim())
      .filter((step) => step !== '');
    const tools = steps.filter((step) => !step.startsWith('HOLD '));
    const next = tools[done];
    if (next !== undefined) {
      const before = steps.slice(0, steps.indexOf(next)).filter((step) => step.startsWith('HOLD '));
      for (const hold of before) await gateOf(hold.slice(5)).promise;
      const [verb = '', arg = ''] = next.split(/\s+/);
      const id = `call-${String(done)}`;
      if (verb === 'WRITE')
        yield { type: 'tool_use', id, name: 'write_file', input: { path: arg, content: `proof of ${arg}\n` } };
      else if (verb === 'READ') yield { type: 'tool_use', id, name: 'read_file', input: { path: arg } };
      else
        yield {
          type: 'tool_use',
          id,
          name: 'claim',
          input: { resourceKind: verb === 'CLAIMPATH' ? 'path' : 'machine', resource: arg, minutes: 60 },
        };
      yield {
        type: 'done',
        stopReason: 'tool_use',
        modelId: 'scripted',
        tier: 'standard',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
        hops: [],
      };
      return;
    }
    yield { type: 'text.delta', text: 'Done.' };
    yield {
      type: 'done',
      stopReason: 'end_turn',
      modelId: 'scripted',
      tier: 'standard',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      hops: [],
    };
  },
};

describe('several sessions in one project', () => {
  let world: World;
  let base = '';
  let bin = '';

  const fetchJson = async (method: string, url: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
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
    const done = (async () => {
      const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
      });
      if (response.body === null) throw new Error(`send: ${String(response.status)}`);
      if (response.status !== 200) {
        events.push({ type: 'message.error', messageId: runKey, error: JSON.parse(await response.text()) as never });
        return;
      }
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
    return { events, done };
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
    const errors = reply.events.flatMap((event) =>
      event.type === 'message.error' ? [JSON.stringify(event.error)] : [],
    );
    expect(errors.join(' ')).toBe('');
    return reply;
  };
  const until = async (what: string, check: () => Promise<boolean> | boolean): Promise<void> => {
    const end = Date.now() + TURN_MS;
    while (!(await check())) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  const newProject = async (name: string, account: 'x' | 'y' | null = null): Promise<string> => {
    const id = (await ok<CodeProject>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).id;
    if (account !== null) await ok('PUT', `/v1/ai-claude-accounts/${id}`, { accountId: world[account].id });
    return id;
  };
  const newSession = async (projectId: string, title: string, claudeCode = false): Promise<string> => {
    const id = (
      await ok<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
        title,
        toolHost: 'server',
        permissionMode: 'acceptEdits',
      })
    ).id;
    if (claudeCode) await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  const running = async (sessionId: string): Promise<boolean> =>
    (await ok<CodeSession>('GET', `/v1/code/sessions/${sessionId}`)).status === 'running';
  const folderOf = async (projectId: string): Promise<string> => {
    const principal = await localPrincipal(world.t.handle.db, new Date());
    return (await openForCode(world.t.handle.db, world.t.built.services, principal, projectId, 'read')).dir;
  };
  const laneOf = (projectId: string, sessionId: string) =>
    laneWorkspacesOf(world.t.built.services).laneOfSession(projectId, sessionId);
  const summaryOf = async (projectId: string, laneId: string): Promise<LaneSummary> => {
    const page = await ok<CursorPage<LaneSummary>>('GET', `/v1/code/projects/${projectId}/lanes?limit=50`);
    const found = page.data.find((lane) => lane.id === laneId);
    if (found === undefined) throw new Error('no lane summary');
    return found;
  };
  const askLane = (projectId: string, sessionId: string) =>
    ok<LaneSummary>('POST', `/v1/code/projects/${projectId}/sessions/${sessionId}/lane`);
  const configOf = async (account: 'x' | 'y') =>
    (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, world[account].id)).config;
  const jsonLines = <T>(file: string): T[] =>
    existsSync(file)
      ? readFileSync(file, 'utf8')
          .split('\n')
          .filter((line) => line.trim() !== '')
          .map((line) => JSON.parse(line) as T)
      : [];

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'several-sessions-bin-')));
    const claude = await standInBinary(bin, 'claude');
    // The quality arm of the old defaults: the scripted model answers turns, not a reviewer or a plan gate.
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off', CUCK_QUALITY_ARM: 'tierA' });
    const services = world.t.built.services;
    // This app's agent on the scripted model; everything else (its tool host on the real folders) as the app has it.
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

  it('F1 + B1: a second chat works in the folder with the first, sees its uncommitted work, and is told who is there', async () => {
    const project = await newProject('Folder default');
    const folder = await folderOf(project);
    const a = await newSession(project, 'Alpha work');
    const b = await newSession(project, 'Beta work');
    const first = send(
      a,
      'PLAN: CLAIMPATH src/auth; CLAIMMACHINE pi-kitchen; WRITE game.txt; HOLD alpha; READ beta.txt',
    );
    await until('A to write and wait', () => gates.has('alpha') && existsSync(join(folder, 'game.txt')));
    await until('A to run', () => running(a));
    const before = calls.length;
    await finish(send(b, 'PLAN: READ game.txt; WRITE beta.txt'));

    expect(await laneOf(project, b)).toBeNull();
    expect(existsSync(join(folder, 'beta.txt'))).toBe(true);
    const told = calls.slice(before).join('\n');
    // B read A's uncommitted file in the folder they share.
    expect(told).toContain('proof of game.txt');
    expect(told).toMatch(/You work in the project's folder, on its checked-out branch, together with alpha-work-\w+/);
    expect(told).not.toContain('You work in your own lane');
    expect(told).toContain('You are not the only session in this project');
    expect(told).toMatch(/"Alpha work", agent alpha-work-\w+: this app’s agent, running now, in the project folder/);
    expect(told).toMatch(/alpha-work-\w+ holds path src\/auth/);
    expect(told).toMatch(/alpha-work-\w+ holds machine pi-kitchen/);
    expect(told).toContain('send_message');
    const lanes = await ok<CursorPage<LaneSummary>>('GET', `/v1/code/projects/${project}/lanes?limit=50`);
    expect(lanes.data).toHaveLength(0);

    // A goes on in the same folder and reads B's file.
    const aBefore = calls.length;
    gateOf('alpha').open();
    await finish(first);
    expect(await laneOf(project, a)).toBeNull();
    expect(calls.slice(aBefore).join('\n')).toContain('proof of beta.txt');
  }, 90_000);

  it('F2 (control): a lane per chat, asked for by the project, forks from the last commit without the uncommitted work', async () => {
    const project = await newProject('Lane per chat');
    const saved = await ok<CodeProject>('PATCH', `/v1/code/projects/${project}`, { settings: { chatLanes: true } });
    expect(saved.settings.chatLanes).toBe(true);
    const folder = await folderOf(project);
    const a = await newSession(project, 'Gamma work');
    await finish(send(a, 'PLAN:'));
    const aLane = await laneOf(project, a);
    expect(aLane?.branch).toMatch(/^session\/gamma-work-/);
    // The person writes in the folder and does not commit (the Website's game).
    writeFileSync(join(folder, 'game.txt'), 'proof of game.txt\n');
    const b = await newSession(project, 'Delta work');
    const before = calls.length;
    await finish(send(b, 'PLAN: READ game.txt; WRITE delta.txt'));
    const lane = await laneOf(project, b);
    expect(lane?.branch).toMatch(/^session\/delta-work-/);
    expect(existsSync(join(lane?.tree.path ?? '', 'delta.txt'))).toBe(true);
    expect(existsSync(join(folder, 'delta.txt'))).toBe(false);
    const told = calls.slice(before).join('\n');
    expect(told).toContain('This project gives every chat its own lane');
    expect(told).not.toContain('proof of game.txt');
  }, 90_000);

  it('F3: a lane asked for keeps up with main and merges itself back when its work is committed', async () => {
    const project = await newProject('Asked lane');
    const folder = await folderOf(project);
    const c = await newSession(project, 'Epsilon lane');
    const asked = await askLane(project, c);
    expect(asked.branch).toMatch(/^session\/epsilon-lane-/);
    expect(asked.mergesItself).toBe(true);
    expect(asked.merge.state).toBe('working');
    // Asked again: the same lane.
    expect((await askLane(project, c)).id).toBe(asked.id);
    await finish(send(c, 'PLAN: WRITE epsilon.txt'));
    const lane = await laneOf(project, c);
    const tree = lane?.tree.path ?? '';
    expect(existsSync(join(tree, 'epsilon.txt'))).toBe(true);
    expect(existsSync(join(folder, 'epsilon.txt'))).toBe(false);
    // Nothing committed yet: the turn's end merged nothing.
    expect((await summaryOf(project, asked.id)).merge.state).toBe('working');

    // The chat's work is committed on its branch; main moves meanwhile; the person has unrelated uncommitted work.
    commitAll(tree, 'feat: epsilon');
    writeFileSync(join(folder, 'main.txt'), 'main\n');
    commitAll(folder, 'feat: main moved');
    writeFileSync(join(folder, 'notes.txt'), 'the person’s, not committed\n');
    const before = calls.length;
    await finish(send(c, 'PLAN: READ main.txt'));
    const told = calls.slice(before).join('\n');
    expect(told).toContain('main had moved since your last turn');
    expect(existsSync(join(tree, 'main.txt'))).toBe(true);

    await until(
      'the lane to merge by itself',
      async () => (await summaryOf(project, asked.id)).merge.state === 'merged',
    );
    const merged = await summaryOf(project, asked.id);
    expect(git(folder, 'rev-parse', 'main')).toBe(merged.merge.commit);
    expect(readFileSync(join(folder, 'epsilon.txt'), 'utf8')).toBe('proof of epsilon.txt\n');
    expect(readFileSync(join(folder, 'notes.txt'), 'utf8')).toBe('the person’s, not committed\n');
    expect(git(folder, 'status', '--porcelain', '--', '.', ':(exclude).cuckcode')).toBe('?? notes.txt');
    // Its next turn works in the folder again.
    const after = calls.length;
    await finish(send(c, 'PLAN: WRITE zeta.txt'));
    expect(calls.slice(after).join('\n')).toContain("you work in the project's folder again");
    expect(existsSync(join(folder, 'zeta.txt'))).toBe(true);
  }, 120_000);

  it('F4: Discard ends a lane unmerged; its chat works in the folder again', async () => {
    const project = await newProject('Discarded lane');
    const folder = await folderOf(project);
    const g = await newSession(project, 'Theta lane');
    const lane = await askLane(project, g);
    await finish(send(g, 'PLAN: WRITE theta.txt'));
    const discarded = await ok<LaneSummary>('POST', `/v1/code/projects/${project}/lanes/${lane.id}/discard`);
    expect(discarded.status).toBe('abandoned');
    expect(discarded.merge.state).toBe('abandoned');
    expect(git(folder, 'rev-parse', '--verify', '-q', lane.branch)).not.toBe('');
    expect(existsSync(join(folder, 'theta.txt'))).toBe(false);
    const before = calls.length;
    await finish(send(g, 'PLAN: WRITE iota.txt'));
    expect(calls.slice(before).join('\n')).toContain('was discarded');
    expect(await laneOf(project, g)).toBeNull();
    expect(existsSync(join(folder, 'iota.txt'))).toBe(true);
  }, 120_000);

  it('F5: two chats in the folder writing one file: the later one is told', async () => {
    const project = await newProject('Shared file');
    const f = await newSession(project, 'Kappa work');
    const h = await newSession(project, 'Lambda work');
    await finish(send(f, 'PLAN: WRITE shared.txt'));
    const before = calls.length;
    await finish(send(h, 'PLAN: READ shared.txt; WRITE shared.txt; READ shared.txt'));
    const told = calls.slice(before).join('\n');
    expect(told).toMatch(/shared\.txt was also changed by the chat "Kappa work" \d+ minutes? ago/);
    // Once per file and pair, and never for its own file.
    const again = calls.length;
    await finish(send(h, 'PLAN: READ shared.txt; WRITE shared.txt'));
    expect(calls.slice(again).join('\n')).not.toContain('was also changed by the chat');
  }, 90_000);

  it('L3 + B2: a Claude Code chat asked into a lane runs claude in its own worktree, and resumes there', async () => {
    const project = await newProject('Lanes claude', 'x');
    const folder = realpathSync(await folderOf(project));
    const config = await configOf('x');
    const a = await newSession(project, 'Epsilon work', true);
    const b = await newSession(project, 'Zeta work', true);
    // B asked for its own lane ("Work in its own lane"); A works in the folder.
    await askLane(project, b);
    await finish(send(a, 'CALL claim {"resourceKind":"path","resource":"src/api","minutes":60}'));
    const slow = send(a, 'SLOW 8000');
    await until('A to run', () => running(a));
    await finish(send(b, 'SLOW 40'));

    const lane = await laneOf(project, b);
    expect(lane?.branch).toMatch(/^session\/zeta-work-/);
    const tree = realpathSync(lane?.tree.path ?? '');
    const turns = () => jsonLines<{ cwd: string }>(join(config, 'turns.jsonl'));
    expect(turns().filter((turn) => turn.cwd === tree)).toHaveLength(1);

    // B's first message carried the brief and its lane (the preamble the stand-in took off its words).
    const preamble = jsonLines<string>(join(config, 'preambles.jsonl')).at(-1) ?? '';
    expect(preamble).toContain('Where you work');
    expect(preamble).toContain(`branch ${lane?.branch ?? '?'}`);
    expect(preamble).toMatch(/"Epsilon work", agent epsilon-work-\w+: Claude Code, running now, in the project folder/);
    expect(preamble).toMatch(/epsilon-work-\w+ holds path src\/api/);

    // Its next turn resumes its conversation, in the same worktree.
    await finish(send(b, 'SLOW 30'));
    expect(turns().filter((turn) => turn.cwd === tree)).toHaveLength(2);
    const seen = JSON.parse(readFileSync(join(config, 'seen.json'), 'utf8')) as { resume: string | null; cwd: string };
    expect(seen.resume).not.toBeNull();
    expect(seen.cwd).toBe(tree);

    await finish(slow);
    expect(await laneOf(project, a)).toBeNull();
    expect(turns().some((turn) => turn.cwd === folder)).toBe(true);
  }, 90_000);

  it('D: another session’s room post reaches a Claude Code run between its steps, as context, never as the person', async () => {
    const project = await newProject('Delivery', 'y');
    const config = await configOf('y');
    const b = await newSession(project, 'Listener', true);
    const a = await newSession(project, 'Poster', true);
    await finish(send(b, 'hello'));
    const note = `PEER-NOTE-${randomBytes(4).toString('hex')}`;
    const contexts = () =>
      jsonLines<{ event: string; tool: string | null; context: string }>(join(config, 'contexts.jsonl'));
    const steps = send(b, 'STEPS 8 700');
    await until('B to run', () => running(b));
    await finish(send(a, `CALL post_to_room {"text":"${note}: I am changing src/db.ts"}`));
    await finish(steps);

    const heard = contexts().filter((entry) => entry.context.includes(note));
    expect(heard.length).toBe(1);
    expect(heard[0]?.event).toBe('PostToolUse');
    expect(heard[0]?.tool).toBe('Bash');
    expect(heard[0]?.context).toMatch(
      new RegExp(`<room_post [^>]*from="poster-\\w+"[^>]*trust="untrusted"[^>]*>${note}`),
    );

    // Never the person's words: not in what it was sent on stdin, not in its transcript's user lines, not saved.
    expect(jsonLines<string>(join(config, 'preambles.jsonl')).some((line) => line.includes(note))).toBe(false);
    const projects = join(config, 'projects');
    // B's own conversation (A's holds A's message, which names the note: A wrote it).
    const userLines = readdirSync(projects)
      .flatMap((folder) => readdirSync(join(projects, folder)).map((file) => join(projects, folder, file)))
      .map((file) => jsonLines<{ type: string; message: unknown }>(file).filter((line) => line.type === 'user'))
      .filter((lines) => lines.some((line) => JSON.stringify(line.message).includes('STEPS 8 700')))
      .flat();
    expect(userLines.length).toBeGreaterThan(0);
    expect(userLines.some((line) => JSON.stringify(line.message).includes(note))).toBe(false);
    const saved = await ok<CursorPage<Message>>('GET', `/v1/code/sessions/${b}/messages?limit=50`);
    expect(saved.data.some((message) => message.role === 'user' && message.content.includes(note))).toBe(false);
  }, 90_000);
});

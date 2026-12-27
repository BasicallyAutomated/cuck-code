/**
 * A1.21–A1.23, P.20 (app half) and L.4/L.9's remains, through the REAL local app: server/main.ts on a
 * fresh SQLite app folder, the environment the desktop app gives it, each launch its own Node process, a stand-in
 * vendor (tests/e2e/code.agent-real.vendor.ts) scripting the agent's tool calls through the real router and runtime.
 *
 *   layout    `get_project_layout` answers the project folder; "write the plan up" and "save the export" land in
 *             the layout's notes/ and outputs/ folders (plans/ is the planning tools' own)
 *   outside   a write outside the project folder is refused without the project's setting (logged
 *             `refused_no_permission`), refused with it but without a reason (`refused_no_reason`), and goes through
 *             with both, logged with its path and reason and listed on the board
 *   tmp       a command's TMPDIR (and `mktemp`) is the session's own scratch inside the project folder
 *   strays    a file a command leaves in the home folder and one in the temp folder are on the board with the session
 *   close     closing a session removes its own scratch and keeps another session's; a closed session takes no reply
 *   scratch   a session started with no project lands every file in a new Scratch project (in the scratch area,
 *             listed under Scratch); promoting it moves the folder to a project's place keeping files and git history
 *   deploy    `request_deploy` in a local session files a pending approval card (the desk's toolset and session port)
 *
 * Negative control: the engine without the project-folders module (no gate and no records: nothing is logged, the
 * board is not there).
 * Mutants (./testing/local-folders-child.ts): `gateSkipped`, `keepScratch` (endSessionFolders not run on close) and
 * `scratchOutside` (TMPDIR outside the project) are each caught. Commands run directly here (LOCAL_SANDBOX=off, the
 * owner's per-machine direct control) so they can leave strays; the gate decides file writes either way.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, describe, expect, it } from 'vitest';
import type {
  ApprovalRequest,
  CodeProject,
  CodeSession,
  CursorPage,
  Message,
  ProjectFolderBoard,
  ScratchCodeSession,
  ScratchProjectList,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { startStandInVendor, type StandInVendor, type VendorTurn } from '../../../tests/e2e/code.agent-real.vendor.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { startFakeTarget, type FakeTarget } from '../incidents/testing/fake-target.ts';
import { sandboxTool } from '../sessions/local-sandbox.ts';

const SERVER_ROOT = join(import.meta.dirname, '..', '..');
const MAIN = join(SERVER_ROOT, 'main.ts');
const CHILD = join(import.meta.dirname, 'testing', 'local-folders-child.ts');
const WAIT_MS = 60_000;
const DATA = '.app';

interface Engine {
  readonly port: number;
  readonly token: string;
  readonly child: ChildProcess;
  readonly exited: Promise<number | string | null>;
}

const running = new Set<ChildProcess>();
const logs: string[] = [];

function launch(
  args: readonly string[],
  dir: string,
  vendor: StandInVendor,
  extra: Readonly<Record<string, string>>,
): Promise<Engine> {
  const token = randomBytes(32).toString('hex');
  const env = {
    PATH: process.env['PATH'],
    HOME: dir,
    TMPDIR: join(dir, 'systmp'),
    HOST: '127.0.0.1',
    PORT: '0',
    LOCAL_TOKEN: token,
    // Its stand-in vendor answers turns, not a reviewer, a critic or a plan gate: the old defaults (`tierA`); every
    // switch on is proven by the benchmark's real runs.
    CUCK_QUALITY_ARM: 'tierA',
    DATABASE_URL: `sqlite:${join(dir, 'cuck.db')}`,
    PROJECTS_ROOT: join(dir, 'projects'),
    PROJECT_FOLDER: DATA,
    NODE_ENV: 'production',
    MIGRATE_ON_START: 'true',
    LOG_LEVEL: 'warn',
    LAN_PORT: '0',
    LOCAL_VAULT_STORE: 'file',
    LOCAL_SANDBOX: 'off',
    OPENAI_API_KEY: `sk-test-${randomBytes(8).toString('hex')}`,
    OPENAI_BASE_URL: vendor.baseUrl,
    ...extra,
  };
  return new Promise((done, fail) => {
    const script = args.length === 0 ? MAIN : CHILD;
    const child = spawn(process.execPath, [script, ...args], {
      env,
      cwd: SERVER_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    running.add(child);
    const exited = new Promise<number | string | null>((resolve) =>
      child.once('exit', (code, signal) => {
        running.delete(child);
        resolve(code ?? signal);
      }),
    );
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`no engine-ready line: ${err.slice(-2000)}`));
    }, WAIT_MS);
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
      logs.push(chunk.toString('utf8'));
    });
    void exited.then(() => {
      clearTimeout(timer);
      fail(new Error(`the engine exited before it was ready: ${err.slice(-2000)}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match === null) {
        logs.push(`${line}\n`);
        return;
      }
      clearTimeout(timer);
      done({ port: Number(match[1]), token, child, exited });
    });
  });
}

async function stop(engine: Engine): Promise<void> {
  if (engine.child.exitCode === null && engine.child.signalCode === null) engine.child.kill('SIGTERM');
  await engine.exited;
}

async function raw(engine: Engine, method: string, path: string, body?: unknown) {
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${engine.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  // A reply answers a stream (its refusal is an error event in it): kept as text.
  if (response.headers.get('content-type')?.includes('text/event-stream') === true)
    return { status: response.status, json: text as unknown };
  return { status: response.status, json: text === '' ? null : (JSON.parse(text) as unknown) };
}

async function call<T>(engine: Engine, method: string, path: string, body?: unknown): Promise<T> {
  const answer = await raw(engine, method, path, body);
  if (answer.status !== 200)
    throw new Error(`${method} ${path}: ${String(answer.status)} ${JSON.stringify(answer.json).slice(0, 400)}`);
  return answer.json as T;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sends one message and reads its reply to the end (prompts are answered meanwhile by `approveMeanwhile`). */
async function ask(engine: Engine, sessionId: string, content: string): Promise<readonly StreamEvent[]> {
  const runKey = `reply-${randomUUID()}`;
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}/v1/code/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${engine.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
    signal: AbortSignal.timeout(WAIT_MS),
  });
  if (response.status !== 200 || response.body === null) throw new Error(`send: ${String(response.status)}`);
  const events: StreamEvent[] = [];
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    await readAll();
  } catch (error) {
    throw new Error(
      `${content}: ${error instanceof Error ? error.message : String(error)}; last events ${JSON.stringify(events.slice(-4)).slice(0, 1500)}; log ${logs.join('').slice(-1500)}`,
      { cause: error },
    );
  }
  return events;
  async function readAll(): Promise<void> {
    if (response.body === null) return;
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
  }
}

const isPrompt = (approval: ApprovalRequest): boolean =>
  typeof (approval.meta as { readonly permissionRequestId?: unknown } | null)?.permissionRequestId === 'string';

/** Approves every agent prompt that waits (the person at the approvals center), until stopped. */
function approveMeanwhile(engine: Engine): { stop(): Promise<void> } {
  const state = { stopped: false };
  const loop = (async () => {
    while (!state.stopped) {
      const page = await call<CursorPage<ApprovalRequest>>(
        engine,
        'GET',
        '/v1/approvals?state=pending&source=agent&limit=50',
      ).catch(() => ({ data: [] as ApprovalRequest[] }));
      // Only the agent's permission prompts (never a deploy card: that one is the person's own decision here).
      for (const approval of page.data.filter((each) => isPrompt(each)))
        await raw(engine, 'POST', `/v1/approvals/${approval.id}/decision`, {
          actionId: 'allow_once',
          argsHash: approval.argsHash,
        }).catch(() => undefined);
      await sleep(120);
    }
  })();
  return {
    async stop() {
      state.stopped = true;
      await loop.catch(() => undefined);
    },
  };
}

type Flow = 'layout' | 'outside' | 'tmp' | 'strays' | 'close' | 'scratch' | 'deploy';
const ALL: readonly Flow[] = ['layout', 'outside', 'tmp', 'strays', 'close', 'scratch', 'deploy'];

/** The vendor: each marker's calls, indexed by how many tool results the turn has; `text` once the script is done. */
type Script = Record<string, readonly (readonly { readonly name: string; readonly args: Record<string, unknown> }[])[]>;
const scripted = (script: Script) => (turn: VendorTurn) => {
  // The person's own marker is the last one: a session's first turn also carries the peers brief, which quotes the
  // other sessions' titles (and their markers) before it.
  const marker = [...turn.prompt.matchAll(/\[([A-Z0-9]+)\]/g)].at(-1)?.[1] ?? '';
  const next = script[marker]?.[turn.results];
  return next === undefined ? { text: `done ${marker}` } : { calls: next };
};

/** One world: a fresh app folder, the flows asked for, and what each found wrong. */
async function world(
  args: readonly string[],
  flows: ReadonlySet<Flow>,
  extra: Readonly<Record<string, string>> = {},
): Promise<string[]> {
  const failures: string[] = [];
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'local-folders-')));
  mkdirSync(join(dir, 'systmp'));
  const outside = join(dir, 'outside', 'settings.json');
  const script: Script = {
    L: [[{ name: 'get_project_layout', args: {} }]],
    PLAN: [
      [
        { name: 'write_file', args: { path: 'notes/plan.md', content: '# plan' } },
        { name: 'write_file', args: { path: 'outputs/export.csv', content: 'a,b' } },
      ],
    ],
    W1: [[{ name: 'write_file', args: { path: outside, content: '{"one":1}' } }]],
    W2: [[{ name: 'write_file', args: { path: outside, content: '{"two":2}' } }]],
    W3: [
      [{ name: 'declare_outside_write', args: { path: outside, reason: 'the editor reads its settings from there' } }],
      [{ name: 'write_file', args: { path: outside, content: '{"three":3}' } }],
    ],
    T: [
      [
        {
          name: 'run_command',
          args: { command: 'printf "%s" "$TMPDIR" > tmpdir.txt; t=$(mktemp); printf "%s" "$t" > mktemp.txt' },
        },
      ],
    ],
    S: [
      [
        {
          name: 'run_command',
          args: { command: `printf x > "$HOME/left-home.txt"; printf y > "${join(dir, 'systmp')}/left-tmp.txt"` },
        },
      ],
    ],
    T2: [[{ name: 'run_command', args: { command: 'printf two > "$TMPDIR/two.txt"' } }]],
    P: [
      [
        { name: 'write_file', args: { path: 'index.html', content: '<canvas id="snake"></canvas>' } },
        { name: 'write_file', args: { path: 'snake.js', content: 'export const speed = 4;' } },
      ],
      // (the next round is asked after two tool results)
      [],
      [
        {
          name: 'run_command',
          args: {
            command:
              'git init -q && git -c user.name=Agent -c user.email=agent@example.com add -A && ' +
              'git -c user.name=Agent -c user.email=agent@example.com commit -qm "snake game"',
          },
        },
      ],
    ],
    D: [[{ name: 'request_deploy', args: { target_id: 'app', version: 'v2', why: 'ship the snake game' } }]],
  };
  const vendor = await startStandInVendor(scripted(script));
  let target: FakeTarget | null = null;
  let engine: Engine | null = null;
  let approver: { stop(): Promise<void> } | null = null;
  const lastResult = (marker: string): string =>
    vendor.requests
      .filter((request) => request.prompt.includes(`[${marker}]`))
      .at(-1)
      ?.resultTexts.join('\n') ?? '';
  try {
    engine = await launch(args, dir, vendor, extra);
    const e = engine;
    await call(e, 'PUT', '/v1/ai-pools', {
      level: 'person',
      ownerId: LOCAL_USER_ID,
      accountIds: [ENV_ACCOUNT_IDS['openai-compatible']],
      borrowFrom: null,
    });
    await call(e, 'PUT', '/v1/models/chains', {
      role: 'coder',
      featureKey: null,
      entries: [{ modelId: 'openai/gpt-5-mini', requires: ['tools'] }],
    });
    approver = approveMeanwhile(e);
    const project = await call<CodeProject>(e, 'POST', '/v1/code/projects', {
      name: 'Folders',
      source: { kind: 'empty' },
    });
    // L.14: a project's folder is its readable name under the projects root.
    const projectDir = existsSync(join(dir, 'projects', 'Folders')) ? join(dir, 'projects', 'Folders') : '';
    if (projectDir === '') failures.push('setup: no folder for the project');
    const start = () =>
      call<CodeSession>(e, 'POST', `/v1/code/projects/${project.id}/sessions`, {
        toolHost: 'server',
        permissionMode: 'acceptEdits',
      });
    const s1 = await start();
    const board = () => call<ProjectFolderBoard>(e, 'GET', `/v1/code/projects/${project.id}/folder`);
    const scratchOf = (sessionId: string) => join(projectDir, DATA, 'scratch', sessionId);

    if (flows.has('layout')) {
      await ask(e, s1.id, '[L] where do files go?');
      if (!lastResult('L').includes(projectDir)) failures.push(`layout: get_project_layout did not answer the folder`);
      // The plan as a note (plans/ itself is the planning tools' own: a direct write there is refused by plan.policy).
      await ask(e, s1.id, '[PLAN] write the plan up and save the export');
      if (!existsSync(join(projectDir, 'notes', 'plan.md'))) failures.push('layout: the write-up is not in notes/');
      if (!existsSync(join(projectDir, 'outputs', 'export.csv')))
        failures.push('layout: the export is not in outputs/');
    }

    if (flows.has('outside')) {
      await ask(e, s1.id, '[W1] write the settings');
      if (existsSync(outside)) failures.push('outside: written without the project setting');
      const first = await board();
      if (!first.writes.some((w) => w.path === outside && w.outcome === 'refused_no_permission'))
        failures.push(`outside: no refused_no_permission row: ${JSON.stringify(first.writes)}`);
      const granted = await call<ProjectFolderBoard>(
        e,
        'PUT',
        `/v1/code/projects/${project.id}/folder/outside-writers/${LOCAL_USER_ID}`,
        { allowed: true },
      );
      if (!granted.mayWriteOutside) failures.push('outside: the project setting did not turn on');
      await ask(e, s1.id, '[W2] write the settings again');
      if (existsSync(outside)) failures.push('outside: written without a reason');
      if (!(await board()).writes.some((w) => w.path === outside && w.outcome === 'refused_no_reason'))
        failures.push('outside: no refused_no_reason row');
      await ask(e, s1.id, '[W3] say why, then write the settings');
      if (!existsSync(outside) || readFileSync(outside, 'utf8') !== '{"three":3}')
        failures.push('outside: not written with the setting and a reason');
      const written = (await board()).writes.find((w) => w.path === outside && w.outcome === 'written');
      if (written?.reason !== 'the editor reads its settings from there' || written.sessionId !== s1.id)
        failures.push(`outside: the written row lacks its reason or session: ${JSON.stringify(written)}`);
    }

    if (flows.has('tmp') || flows.has('close')) {
      await ask(e, s1.id, '[T] make a temporary file');
      const tmp = existsSync(join(projectDir, 'tmpdir.txt'))
        ? readFileSync(join(projectDir, 'tmpdir.txt'), 'utf8')
        : '';
      const made = existsSync(join(projectDir, 'mktemp.txt'))
        ? readFileSync(join(projectDir, 'mktemp.txt'), 'utf8')
        : '';
      if (flows.has('tmp')) {
        if (tmp !== scratchOf(s1.id)) failures.push(`tmp: TMPDIR is ${tmp}, not ${scratchOf(s1.id)}`);
        if (!made.startsWith(`${scratchOf(s1.id)}/`)) failures.push(`tmp: mktemp made ${made}`);
      }
    }

    if (flows.has('strays')) {
      await ask(e, s1.id, '[S] leave two files');
      const strays = (await board()).strays;
      for (const path of [join(dir, 'left-home.txt'), join(dir, 'systmp', 'left-tmp.txt')])
        if (!strays.some((stray) => stray.path === path && stray.sessionId === s1.id && stray.via === 'watch'))
          failures.push(
            `strays: ${path} (${existsSync(path) ? 'written' : 'never written'}) is not on the board with its session: ${JSON.stringify(strays)}`,
          );
    }

    if (flows.has('close')) {
      const s2 = await start();
      await ask(e, s2.id, '[T2] make a temporary file');
      if (!existsSync(join(scratchOf(s2.id), 'two.txt'))) failures.push('close: the second session has no scratch');
      if (!existsSync(scratchOf(s1.id))) failures.push('close: the first session has no scratch to remove');
      const closed = await raw(e, 'PATCH', `/v1/code/sessions/${s1.id}`, { status: 'closed' });
      if (closed.status !== 200) failures.push(`close: answered ${String(closed.status)}`);
      if (existsSync(scratchOf(s1.id))) failures.push("close: the closed session's scratch is still there");
      if (!existsSync(join(scratchOf(s2.id), 'two.txt'))) failures.push("close: another session's scratch went too");
      const again = await raw(e, 'POST', `/v1/code/sessions/${s1.id}/messages`, {
        clientMessageId: 'after-close-q',
        assistantClientMessageId: 'after-close',
        content: 'hello',
      });
      const refusedReply =
        again.status !== 200 || (typeof again.json === 'string' && again.json.includes('This session is closed'));
      if (!refusedReply)
        failures.push(`close: a closed session took a reply: ${JSON.stringify(again.json).slice(0, 300)}`);
    }

    if (flows.has('scratch')) {
      const made = await call<ScratchCodeSession>(e, 'POST', '/v1/code/scratch/sessions', {
        title: 'snake game',
        toolHost: 'server',
        permissionMode: 'acceptEdits',
      });
      const scratchDir = join(dir, 'projects', 'scratch', made.project.id);
      await ask(e, made.session.id, '[P] make a browser snake game');
      for (const name of ['index.html', 'snake.js'])
        if (!existsSync(join(scratchDir, name))) failures.push(`scratch: ${name} is not in the Scratch project`);
      const listed = await call<ScratchProjectList>(e, 'GET', '/v1/code/scratch/projects');
      if (!listed.projects.some((p) => p.id === made.project.id)) failures.push('scratch: not listed under Scratch');
      const promoted = await call<CodeProject>(e, 'POST', `/v1/code/projects/${made.project.id}/promote`, {
        name: 'Snake game',
      });
      if (promoted.name !== 'Snake game') failures.push(`scratch: promoted as ${promoted.name}`);
      // Promoted, it moves to its readable folder under its new name (L.14).
      const placed = existsSync(join(dir, 'projects', 'Snake game')) ? join(dir, 'projects', 'Snake game') : '';
      if (placed === '' || existsSync(scratchDir)) failures.push('scratch: the folder did not move to its place');
      else {
        for (const name of ['index.html', 'snake.js'])
          if (!existsSync(join(placed, name))) failures.push(`scratch: ${name} was not kept`);
        const log = execFileSync('git', ['-C', placed, 'log', '--format=%s'], { encoding: 'utf8' });
        if (!log.includes('snake game')) failures.push(`scratch: the git history was not kept: ${log}`);
      }
      const after = await call<ScratchProjectList>(e, 'GET', '/v1/code/scratch/projects');
      if (after.projects.some((p) => p.id === made.project.id)) failures.push('scratch: still listed under Scratch');
      const history = await call<CursorPage<Message>>(
        e,
        'GET',
        `/v1/code/sessions/${made.session.id}/messages?limit=50`,
      );
      if (!history.data.some((m) => m.role === 'assistant')) failures.push("scratch: the session's history was lost");
    }

    if (flows.has('deploy')) {
      target = await startFakeTarget({ projectId: randomUUID(), initial: 'v1', deliver: () => Promise.resolve() });
      await call(e, 'PUT', '/v1/deploys/settings', {
        runner: { url: target.apiUrl, clientId: 'hub', secretFile: target.secretFile },
        targets: [{ id: 'app', name: 'The app' }],
      });
      const s3 = await start();
      await ask(e, s3.id, '[D] deploy it');
      const cards = (
        await call<CursorPage<ApprovalRequest>>(e, 'GET', '/v1/approvals?state=pending&limit=50')
      ).data.filter((card) => card.tool === 'request_deploy' && !isPrompt(card));
      if (cards.length !== 1) failures.push(`deploy: ${String(cards.length)} pending deploy cards; ${lastResult('D')}`);
      for (const card of cards)
        await raw(e, 'POST', `/v1/approvals/${card.id}/decision`, { actionId: 'reject', argsHash: card.argsHash });
    }
  } catch (error) {
    failures.push(`threw: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await approver?.stop();
    if (engine !== null) await stop(engine);
    await target?.close();
    await vendor.close();
    await rm(dir, { recursive: true, force: true });
  }
  // A verifier's record of what each world found (FOLDERS_PROOF_LOG: a file the run appends to).
  const record = process.env['FOLDERS_PROOF_LOG'];
  if (record !== undefined && record !== '')
    appendFileSync(record, `${JSON.stringify({ args, flows: [...flows], failures })}\n`);
  return failures;
}

const sandboxed = await sandboxTool();

describe('project folders in the real local app (A1.21–A1.23, P.20, L.4/L.9)', () => {
  afterAll(() => {
    for (const child of running) child.kill('SIGKILL');
  });

  it('the real engine: every flow holds', { timeout: 300_000 }, async () => {
    expect(await world([], new Set(ALL))).toEqual([]);
  });

  // Sandboxed commands (the default where this machine can make the sandbox): the gate applies the same way.
  it.skipIf(sandboxed === null)(
    'sandboxed (LOCAL_SANDBOX on): the outside gate and the scratch TMPDIR hold',
    { timeout: 120_000 },
    async () => {
      expect(await world([], new Set<Flow>(['outside', 'tmp']), { LOCAL_SANDBOX: 'on' })).toEqual([]);
    },
  );

  it(
    'negative control: without the project-folders module no outside write is logged (no board)',
    { timeout: 120_000 },
    async () => {
      const failures = await world(['--without', 'project-folders'], new Set<Flow>(['outside']));
      expect(failures.some((f) => f.includes('/folder: 404'))).toBe(true);
    },
  );

  it('mutant gateSkipped: a write outside goes through with no setting (caught)', { timeout: 120_000 }, async () => {
    const failures = await world(['--mutant', 'gateSkipped'], new Set<Flow>(['outside']));
    expect(failures.some((f) => f.startsWith('outside: written without the project setting'))).toBe(true);
  });

  it('mutant keepScratch: closing leaves the scratch (caught)', { timeout: 120_000 }, async () => {
    const failures = await world(['--mutant', 'keepScratch'], new Set<Flow>(['close']));
    expect(failures).toContain("close: the closed session's scratch is still there");
  });

  it('mutant scratchOutside: TMPDIR outside the project (caught)', { timeout: 120_000 }, async () => {
    const failures = await world(['--mutant', 'scratchOutside'], new Set<Flow>(['tmp']));
    expect(failures.some((f) => f.startsWith('tmp: TMPDIR is'))).toBe(true);
  });
});

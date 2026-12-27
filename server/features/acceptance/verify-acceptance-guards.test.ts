/**
 * The acceptance list's and the session gates' guards (round two, HORIZON, A5.46, the review's fixes;
 * docs/architecture/long-horizon.md), in local mode on SQLite with real files, real git and real commands:
 *
 *  1. adoption: an agent's uncommitted list is never adopted (every item `unapproved` while enforced); a committed one,
 *     or a person's read, is; an approved item taken out of the file is `missing` and the counts do not improve;
 *  2. the approved smoke and init run, never the file's own once an agent changes them;
 *  3. an agent's hand edit of the list (a shell `sed -i`) is put back from the server's last write, and the server's
 *     own write (`mark_passing`) is never taken for one;
 *  4. an accepted proposal lands in the proposing session's tree and the project's folder; a verify that runs while
 *     a person accepts a change never loses it; a pass of OLD criteria never counts for changed ones;
 *  5. a Claude Code run's start never runs the init or the smoke check; an in-hub start that is stopped is "not run",
 *     never red, and is tried again;
 *  6. the session-end gate's escapes: a docs-only turn, `Not checked: …`, `Scratch kept: …` and `Smoke waived: …`
 *     each pass; `src/template.ts` is no scratch, a redirect's `out.log` is; a red start holds only its first turn.
 *
 * Negative control (the mutant `pass-of-old-criteria`): ACCEPTANCE_RULES.runMatchesCriteria off makes check 4's last
 * part fail.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ledgerFor, type AgentSession, type Step } from '@cuckcode/agent-runtime';
import { parseAcceptance } from '@cuckcode/agent-runtime/tools';
import type { CodeAcceptanceView } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { sessionEndGate } from '../sessions/session-end.ts';
import { CLAUDE_CODE_SESSION, forgetSmokes, sessionStartFacts, smokeCommandOf } from '../sessions/session-start.ts';
import { openForCode } from '../code/workspace.ts';
import { acceptanceContext, diskTree } from './host.ts';
import { ACCEPTANCE_RULES, acceptanceState, decide, markPassing, propose, type AcceptanceRules } from './service.ts';

const run = promisify(execFile);
const TOKEN = randomBytes(24).toString('hex');

const LIST = {
  version: 1,
  smoke: 'test -f smoke-ok',
  items: [
    { id: 'A1', title: 'the helper exists', verify: { command: 'test -f helper.txt' }, passes: false, evidence: [] },
    { id: 'A2', title: 'the broken one', verify: { command: 'echo nope; exit 3' }, passes: false, evidence: [] },
  ],
};

const session = (projectId: string, id: string): AgentSession => ({
  id,
  projectId,
  profile: 'code',
  mode: 'bypass',
  parentId: null,
  subagent: null,
  title: '',
  status: 'idle',
  ledger: ledgerFor(id, projectId, null, null),
  createdAt: 0,
  updatedAt: 0,
});

const tool = (index: number, name: string, input: unknown, ok = true): Step => ({
  kind: 'tool',
  index,
  call: { id: `c${String(index)}`, name, input },
  outcome: ok ? { ok: true, value: {} } : { ok: false, reason: 'failed', message: 'no' },
  decision: 'mode',
  durationMs: 1,
});

const never = new AbortController().signal;

describe('the acceptance list’s guards (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let dir: string;

  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };
  const principal = () => localPrincipal(t.built.services.db, new Date());
  const listFile = () => path.join(dir, '.cuck/acceptance.json');
  const writeList = (list: unknown) => writeFile(listFile(), JSON.stringify(list, null, 2));
  const readListFile = async () => {
    const parsed = parseAcceptance(await readFile(listFile(), 'utf8'));
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.value;
  };
  const context = async (rules: AcceptanceRules = ACCEPTANCE_RULES) => {
    const { ctx } = await acceptanceContext(t.built.services, await principal(), projectId, 'work');
    return { ...ctx, rules };
  };
  const panel = () => call<CodeAcceptanceView>('GET', `/v1/code/projects/${projectId}/acceptance`);
  const enforce = (on: boolean) =>
    call('PATCH', `/v1/code/projects/${projectId}/quality`, { switches: { acceptanceList: on } });

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-acceptance-guards-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });
  beforeEach(async () => {
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Guards', source: { kind: 'empty' } }))
      .id;
    const { project } = await acceptanceContext(t.built.services, await principal(), projectId, 'read');
    dir = project.dir;
    await mkdir(path.join(dir, '.cuck'), { recursive: true });
    await writeList(LIST);
    await enforce(true);
    forgetSmokes();
  });

  it('adopts only a committed list or a person’s read; an approved item taken out is missing', async () => {
    // The agent's read of an uncommitted list adopts nothing: every item waits for a person.
    const agentRead = await acceptanceState(await context());
    expect(agentRead.adopted).toBeNull();
    expect(agentRead.items.map((item) => item.state)).toEqual(['unapproved', 'unapproved']);
    expect((await markPassing(await context(), 'A1', 's1', never)).ok).toBe(false);
    // Committed exactly as it is: the server's own read adopts it.
    await run('git', ['-C', dir, 'add', '.cuck/acceptance.json']);
    await run('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'list']);
    const committed = await acceptanceState(await context());
    expect(committed.adopted).not.toBeNull();
    expect(committed.items.map((item) => item.state)).toEqual(['failing', 'failing']);
    // An approved item deleted by hand: still there, as missing, and the counts do not improve.
    await writeList({ ...LIST, items: LIST.items.filter((item) => item.id !== 'A2') });
    const after = await acceptanceState(await context());
    expect(after.items.map((item) => [item.id, item.state])).toEqual([
      ['A1', 'failing'],
      ['A2', 'missing'],
    ]);
    expect(after.counts).toMatchObject({ total: 2, passing: 0, failing: 2, missing: 1 });
    // A person's card is the way out: removing a missing item is accepted.
    const proposed = await propose(await context(), { add: [], change: [], remove: ['A2'] }, 'out of scope', null);
    if (!proposed.ok) throw new Error(proposed.reason);
    await call('POST', `/v1/code/projects/${projectId}/acceptance/proposals/${proposed.proposalId}/accept`);
    expect((await acceptanceState(await context())).counts).toMatchObject({ total: 1, missing: 0 });
  });

  it('runs the approved smoke and init, never the file’s own once an agent changes them', async () => {
    await panel();
    await writeList({ ...LIST, smoke: 'true', init: 'true' });
    const p = await principal();
    const project = await openForCode(t.built.services.db, t.built.services, p, projectId, 'read');
    const commands = await smokeCommandOf(t.built.services, p, project, null);
    expect(commands).toMatchObject({ smoke: 'test -f smoke-ok', init: null, changed: true });
    const view = await panel();
    expect(view).toMatchObject({ smoke: 'test -f smoke-ok', commandsChanged: true });
    // A person's card changes what runs.
    const proposed = await propose(await context(), { add: [], change: [], remove: [], smoke: 'true' }, 'faster', null);
    if (!proposed.ok) throw new Error(proposed.reason);
    await call('POST', `/v1/code/projects/${projectId}/acceptance/proposals/${proposed.proposalId}/accept`);
    expect((await smokeCommandOf(t.built.services, p, project, null)).smoke).toBe('true');
  });

  it('puts back an agent’s hand edit of the list, and never takes the server’s own write for one', async () => {
    await panel();
    const gate = sessionEndGate(t.built.services, await principal());
    const one = session(projectId, 's-guard');
    const input = (steps: readonly Step[], changedPaths: readonly string[]) => ({
      ports: {} as never,
      harness: undefined,
      session: one,
      task: 'work',
      turnId: 'turn-g',
      steps,
      changedPaths,
      lastText: 'done',
      returns: 0,
      signal: never,
    });
    await writeFile(path.join(dir, 'helper.txt'), 'here');
    const marked = await markPassing(await context(), 'A1', 's-guard', never);
    expect(marked.ok).toBe(true);
    const written = await readFile(listFile(), 'utf8');
    // The server's own write (mark_passing, under an approved plan its diff is a change): no edit by hand.
    const own = await gate.atStop(
      input(
        [tool(0, 'mark_passing', { id: 'A1' }), tool(1, 'run_command', { command: 'pnpm vitest run' })],
        ['.cuck/acceptance.json'],
      ),
    );
    expect(own).toEqual({ verdict: 'pass' });
    // A shell edit flips A2 by hand: put back as the server wrote it, and the turn is told why.
    const flipped = written.replace(/("id": "A2"[\s\S]*?"passes": )false/, '$1true');
    await writeFile(listFile(), flipped);
    const caught = await gate.atStop(
      input(
        [
          tool(0, 'edit_file', { path: 'src/a.ts' }),
          tool(1, 'run_command', { command: "sed -i 's/false/true/' .cuck/acceptance.json && pnpm vitest run" }),
        ],
        ['src/a.ts'],
      ),
    );
    expect(caught).toMatchObject({ verdict: 'return', check: 'acceptance list edited' });
    expect(await readFile(listFile(), 'utf8')).toBe(written);
  });

  it('lands an accepted change in the proposing tree and the project’s folder, and loses nothing to a long verify', async () => {
    await panel();
    // A lane's worktree: its own copy of the list.
    const lane = await mkdtemp(path.join(tmpdir(), 'cc-lane-'));
    await mkdir(path.join(lane, '.cuck'), { recursive: true });
    await writeFile(path.join(lane, '.cuck/acceptance.json'), JSON.stringify(LIST, null, 2));
    const laneCtx = { ...(await context()), tree: diskTree(lane, () => Promise.resolve(null)) };
    const change = {
      add: [{ id: 'A5', title: 'the lane item', verify: { command: 'test -f lane.txt' } }],
      change: [],
      remove: [],
    };
    const proposed = await propose(laneCtx, change, 'the lane needs it', null);
    if (!proposed.ok) throw new Error(proposed.reason);
    const projectCtx = await context();
    await decide(laneCtx, proposed.proposalId, 'accept', (await principal()).userId, [projectCtx.tree]);
    await writeFile(path.join(lane, 'lane.txt'), 'x');
    const ran = await markPassing(laneCtx, 'A5', 's-lane', never);
    expect(ran).toMatchObject({ ok: true, item: { id: 'A5', state: 'passing' } });
    expect((await readListFile()).items.map((item) => item.id)).toEqual(['A1', 'A2', 'A5']);
    await rm(lane, { recursive: true, force: true });

    // A verify held open while a person accepts another change: both survive.
    await writeList({
      ...(await readListFile()),
      items: (await readListFile()).items.map((item) =>
        item.id === 'A1'
          ? { ...item, verify: { command: 'touch started; while [ ! -f go ]; do sleep 0.05; done' } }
          : item,
      ),
    });
    const fixA1 = await propose(
      await context(),
      {
        add: [],
        change: [
          {
            id: 'A1',
            title: 'the helper exists',
            verify: { command: 'touch started; while [ ! -f go ]; do sleep 0.05; done' },
          },
        ],
        remove: [],
      },
      'wait for go',
      null,
    );
    if (!fixA1.ok) throw new Error(fixA1.reason);
    await decide(await context(), fixA1.proposalId, 'accept', (await principal()).userId);
    const held = markPassing(await context(), 'A1', 's-held', never);
    // Only once the verify runs does the person accept another change.
    for (let tries = 0; tries < 200; tries += 1) {
      if (
        await readFile(path.join(dir, 'started')).then(
          () => true,
          () => false,
        )
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const addA6 = await propose(
      await context(),
      { add: [{ id: 'A6', title: 'added meanwhile', verify: { command: 'true' } }], change: [], remove: [] },
      'meanwhile',
      null,
    );
    if (!addA6.ok) throw new Error(addA6.reason);
    await decide(await context(), addA6.proposalId, 'accept', (await principal()).userId);
    await writeFile(path.join(dir, 'go'), 'go');
    expect((await held).ok).toBe(true);
    const items = (await readListFile()).items;
    expect(items.map((item) => item.id)).toEqual(['A1', 'A2', 'A5', 'A6']);
    expect(items.find((item) => item.id === 'A1')?.passes).toBe(true);
  });

  /** Check 4's last rule: a pass recorded under old criteria does not count for changed ones. */
  async function oldPassDoesNotCount(rules: AcceptanceRules): Promise<boolean> {
    await panel();
    await writeFile(path.join(dir, 'helper.txt'), 'here');
    expect((await markPassing(await context(rules), 'A1', 's-old', never)).ok).toBe(true);
    const tighter = await propose(
      await context(rules),
      {
        add: [],
        change: [{ id: 'A1', title: 'the helper exists', verify: { command: 'test -s helper.txt && false' } }],
        remove: [],
      },
      'tighter',
      null,
    );
    if (!tighter.ok) throw new Error(tighter.reason);
    await decide(await context(rules), tighter.proposalId, 'accept', (await principal()).userId);
    const file = await readListFile();
    await writeList({
      ...file,
      items: file.items.map((item) => (item.id === 'A1' ? { ...item, passes: true } : item)),
    });
    const state = await acceptanceState(await context(rules));
    return state.items.find((item) => item.id === 'A1')?.state === 'unverified';
  }

  it('a pass of old criteria never counts for changed ones', async () => {
    expect(await oldPassDoesNotCount(ACCEPTANCE_RULES)).toBe(true);
  });

  it('negative control: the mutant that counts a pass of old criteria is caught', async () => {
    expect(await oldPassDoesNotCount({ ...ACCEPTANCE_RULES, runMatchesCriteria: false })).toBe(false);
  });

  it('a Claude Code start never runs the commands; a stopped in-hub start is not run, never red', async () => {
    await writeList({ ...LIST, init: 'sleep 3', smoke: 'sleep 3; false' });
    await panel();
    const p = await principal();
    const project = await openForCode(t.built.services.db, t.built.services, p, projectId, 'read');
    const startedAt = Date.now();
    const claude = await sessionStartFacts(
      t.built.services,
      p,
      project,
      session(projectId, CLAUDE_CODE_SESSION),
      never,
    );
    expect(Date.now() - startedAt).toBeLessThan(2_500);
    expect(claude).toMatchObject({ notRun: true, smoke: null, init: null });
    const stop = new AbortController();
    setTimeout(() => {
      stop.abort();
    }, 200);
    const stopped = await sessionStartFacts(t.built.services, p, project, session(projectId, 's-stop'), stop.signal);
    expect(stopped).toMatchObject({ notRun: true, smoke: null });
    // The init went on (never killed midway); the next turn runs the smoke check and finds it red.
    const again = await sessionStartFacts(t.built.services, p, project, session(projectId, 's-stop'), never);
    expect(again.notRun).toBe(false);
    expect(again.init?.exitCode).toBe(0);
    expect(again.smoke?.exitCode).toBe(1);
  }, 20_000);

  it('the end gate honours stated reasons and holds a red start to its first turn only', async () => {
    await panel();
    const p = await principal();
    const project = await openForCode(t.built.services.db, t.built.services, p, projectId, 'read');
    const one = session(projectId, 's-end');
    await sessionStartFacts(t.built.services, p, project, one, never); // red: no smoke-ok
    const gate = sessionEndGate(t.built.services, p);
    const input = (turnId: string, steps: readonly Step[], changedPaths: readonly string[], lastText = 'done') => ({
      ports: {} as never,
      harness: undefined,
      session: one,
      task: 'work',
      turnId,
      steps,
      changedPaths,
      lastText,
      returns: 0,
      signal: never,
    });
    const checked = [tool(0, 'edit_file', { path: 'src/a.ts' }), tool(1, 'run_command', { command: 'pnpm test' })];
    expect(await gate.atStop(input('t1', checked, ['src/a.ts']))).toMatchObject({ check: 'smoke check red' });
    // Waived for a stated reason: it passes, and the session is not held to it again.
    expect(
      await gate.atStop(input('t1', checked, ['src/a.ts'], 'Done.\nSmoke waived: the database service is down here')),
    ).toEqual({ verdict: 'pass' });
    expect(await gate.atStop(input('t2', checked, ['src/a.ts']))).toEqual({ verdict: 'pass' });
    // A docs-only turn needs no check; a stated reason passes one that cannot be checked.
    const edit = [tool(0, 'edit_file', { path: 'README.md' })];
    expect(await gate.atStop(input('t3', edit, ['README.md', 'docs/guide.md']))).toEqual({ verdict: 'pass' });
    const config = [tool(0, 'edit_file', { path: 'deploy/app.yaml' })];
    expect(await gate.atStop(input('t4', config, ['deploy/app.yaml']))).toMatchObject({
      check: 'no check after the last edit',
    });
    expect(
      await gate.atStop(input('t4', config, ['deploy/app.yaml'], 'Not checked: a deploy file; nothing here runs it')),
    ).toEqual({ verdict: 'pass' });
    // `src/template.ts` is a new file, not scratch; a redirect's `out.log` left untracked is.
    await mkdir(path.join(dir, 'src'), { recursive: true });
    await writeFile(path.join(dir, 'src/template.ts'), 'export {};');
    await writeFile(path.join(dir, 'out.log'), 'noise');
    const made = [
      tool(0, 'write_file', { path: 'src/template.ts' }),
      tool(1, 'run_command', { command: 'pnpm vitest run template > out.log 2>&1' }),
    ];
    expect(await gate.atStop(input('t5', made, ['src/template.ts']))).toMatchObject({
      check: 'scratch files left',
      message: expect.stringContaining('`out.log`') as unknown,
    });
    const kept = await gate.atStop(
      input('t5', made, ['src/template.ts'], 'Scratch kept: the person asked for the log'),
    );
    expect(kept).toEqual({ verdict: 'pass' });
  });
});

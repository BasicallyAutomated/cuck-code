/**
 * The file-state ledger (round two, HORIZON, A5.46; docs/architecture/long-horizon.md), in local mode on SQLite:
 *
 *  1. one step's entries: a read is `examined`, a whole-file write to an unseen path `created`, an edit `modified`,
 *     `mv`/`rm` in a shell command `deleted` + `created`, a failed call nothing; the fold keeps the strongest op;
 *  2. a REAL turn of the runtime feeds the server's ledger (the loop's `recordFileState` seam into code_file_state),
 *     with each entry's why taken from the round's words, and nothing at all with the switch off;
 *  3. the handoff written at the turn's end carries the ledger, and so does an agent's own handoff;
 *  4. under ExecPlan, an agent's handoff without Progress is refused, and the server's own has one;
 *  5. a handoff started from the last one carries THIS session's ledger, never the old one;
 *  6. the acceptance tools are offered (and lent) only while their switch is on: every switch off is the tool list
 *     before round two.
 *
 * Negative control (the mutant `ledger-missing-from-handoff`): with HANDOFF_RULES.ledgerInHandoff off, check 3 fails.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  createRuntime,
  fileStateEntriesOf,
  foldFileState,
  type ModeCeiling,
  type SurfaceProfile,
} from '@cuckcode/agent-runtime';
import {
  QUALITY_ALL_OFF,
  QUALITY_DEFAULTS,
  qualityHooks,
  switchedOn,
  type QualitySwitches,
} from '@cuckcode/agent-runtime/quality';
import {
  createAcceptanceToolSet,
  defineTool,
  defineToolSet,
  type AcceptanceAccess,
} from '@cuckcode/agent-runtime/tools';
import {
  countingIds,
  done,
  fakePorts,
  manualClock,
  memorySessionStore,
  scriptedModel,
  type ScriptedReply,
} from '@cuckcode/agent-runtime/testing';
import { jsonSchemaOf, person, strings } from '../../../tests/unit/agent-runtime/support.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { callerOf } from '../memory/engine.ts';
import { documentsDb } from '../memory/documents/repo.ts';
import { HANDOFF_RULES, LEDGER_HEADING, ProjectDocumentsService, withLedger } from '../memory/documents/service.ts';
import { sessionEnded } from '../memory/documents/session.ts';
import { dbFileState } from './file-state.ts';

const TOKEN = randomBytes(24).toString('hex');
const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['local'], maxStepsPerTurn: 12 };
const BYPASS: ModeCeiling = { max: 'bypass', reason: 'keys' };

/**
 * File tools by Claude Code's names (this app's own are taken by the registered `files` folder), doing nothing: the
 * ledger reads a call's name and input, never the disk, and maps both tool families the same way.
 */
const fileTools = defineToolSet('local', () =>
  (['Read', 'Write', 'Edit'] as const).map((name) =>
    defineTool({
      name,
      description: name,
      input: strings('path'),
      inputJsonSchema: { type: 'object' },
      readOnly: name === 'Read',
      effect: 'edit',
      tier: 1,
      target: (input) => input.path,
      execute: () => Promise.resolve({ ok: true, value: {} }),
    }),
  ),
);

const call = (id: string, name: string, file: string) =>
  ({ type: 'tool_use', id, name, input: { path: file } }) as const;

/** Reads the board, writes a new helper, edits the board, then says done. */
const SCRIPT: readonly ScriptedReply[] = [
  [
    { type: 'text.delta', text: 'Reading the board to see how lanes are counted.' },
    call('c1', 'Read', 'src/board.ts'),
    done('tool_use'),
  ],
  [
    { type: 'text.delta', text: 'Adding a helper that counts quiet lanes.' },
    call('c2', 'Write', 'src/quiet.ts'),
    done('tool_use'),
  ],
  [
    { type: 'text.delta', text: 'Using the helper on the board.' },
    call('c3', 'Edit', 'src/board.ts'),
    done('tool_use'),
  ],
  [{ type: 'text.delta', text: 'Done: quiet lanes are counted.' }, done('end_turn')],
];

describe('the file-state ledger (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-file-state-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const made = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Ledger', source: { kind: 'empty' } },
    });
    projectId = made.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const principal = () => localPrincipal(t.built.services.db, new Date());

  /** One real turn with the server's ledger plugged in, under `switches`; answers the session id. */
  async function turn(switches: QualitySwitches): Promise<string> {
    const ledger = dbFileState(t.built.services, await principal());
    if (ledger === null) throw new Error('no ledger');
    const clock = manualClock();
    const newId = countingIds(`s${randomBytes(3).toString('hex')}`);
    const runtime = createRuntime(
      fakePorts({ model: scriptedModel(SCRIPT), sessions: memorySessionStore(newId, clock), clock, newId }),
      PROFILE,
      {
        jsonSchemaOf,
        extraToolSets: [fileTools],
        system: () => 'You are the agent.',
        quality: qualityHooks({ switches: () => Promise.resolve(switches), fileState: ledger }),
      },
    );
    const session = await runtime.createSession({ projectId, title: 't', mode: 'bypass', ceiling: BYPASS });
    const ran = await runtime.runTurn(session.id, 'count quiet lanes', person(), new AbortController().signal);
    expect(ran.status).toBe('done');
    return session.id;
  }

  it('maps one step to its entries and folds them by the strongest op', () => {
    const at = { turnId: 't1', intent: 'Reading the board. Then more.', changed: [] as string[] };
    expect(
      fileStateEntriesOf({ ...at, tool: 'read_file', input: { path: './a.ts' }, ok: true, paths: ['a.ts'] }),
    ).toEqual([{ path: 'a.ts', op: 'examined', why: 'Reading the board.', turnId: 't1' }]);
    expect(fileStateEntriesOf({ ...at, tool: 'write_file', input: {}, ok: true, paths: ['n.ts'] })[0]?.op).toBe(
      'created',
    );
    expect(
      fileStateEntriesOf({ ...at, tool: 'write_file', input: {}, ok: true, paths: ['n.ts'] }, () => true)[0]?.op,
    ).toBe('modified');
    expect(fileStateEntriesOf({ ...at, tool: 'Edit', input: { file_path: 'b.ts' }, ok: true, paths: [] })[0]?.op).toBe(
      'modified',
    );
    expect(fileStateEntriesOf({ ...at, tool: 'write_file', input: {}, ok: false, paths: ['x.ts'] })).toEqual([]);
    const moved = fileStateEntriesOf({
      ...at,
      tool: 'run_command',
      input: { command: 'git mv old.ts new.ts && rm junk.log' },
      ok: true,
      paths: [],
    });
    expect(moved.map((entry) => `${entry.op} ${entry.path}`)).toEqual([
      'deleted old.ts',
      'created new.ts',
      'deleted junk.log',
    ]);
    const folded = foldFileState([
      { path: 'a.ts', op: 'examined', why: 'look', turnId: 't1' },
      { path: 'a.ts', op: 'modified', why: 'fix', turnId: 't2' },
      { path: 'a.ts', op: 'examined', why: 'recheck', turnId: 't3' },
      { path: 'b.ts', op: 'created', why: 'new', turnId: 't1' },
      { path: 'b.ts', op: 'modified', why: 'tweak', turnId: 't2' },
    ]);
    expect(folded).toEqual([
      { path: 'a.ts', op: 'modified', why: 'fix', turnId: 't2' },
      { path: 'b.ts', op: 'created', why: 'new', turnId: 't1' },
    ]);
  });

  it('a real turn feeds the server’s ledger, each entry with the round’s words; nothing with the switch off', async () => {
    const sessionId = await turn(QUALITY_DEFAULTS);
    const ledger = dbFileState(t.built.services, await principal());
    const entries = await ledger?.snapshot(sessionId);
    expect(entries?.map(({ path: file, op, why }) => ({ file, op, why }))).toEqual([
      { file: 'src/board.ts', op: 'modified', why: 'Using the helper on the board.' },
      { file: 'src/quiet.ts', op: 'created', why: 'Adding a helper that counts quiet lanes.' },
    ]);
    const off = await turn(QUALITY_ALL_OFF);
    expect(await ledger?.snapshot(off)).toEqual([]);
    // A new session's start sees the newest other session's ledger.
    expect((await ledger?.previous(projectId, 'someone-else'))?.sessionId).toBe(sessionId);
  });

  /** The handoff a turn's end writes for `sessionId`, and an agent's own: do both carry the ledger? */
  async function handoffsCarryLedger(sessionId: string): Promise<boolean> {
    const p = await principal();
    const service = new ProjectDocumentsService(
      documentsDb(t.built.services.db),
      p.org?.id ?? '',
      t.built.services.now,
    );
    const caller = callerOf(p, [projectId]);
    await sessionEnded(service, caller, {
      projectId,
      sessionId,
      lastText: 'Done: quiet lanes are counted.',
      openItems: [],
      changedPaths: ['src/board.ts', 'src/quiet.ts'],
    });
    const auto = (await service.versions(caller, projectId, 'handoff')).current?.body ?? '';
    await service.write(caller, {
      projectId,
      kind: 'handoff',
      // A handoff with its Progress (exec plan, on by default): the ledger is appended to it as to any other.
      body: `## Where I left off\n\nMy own words (${sessionId}).\n\n## Progress\n\n- [x] (2026-11-27 10:00Z) quiet lanes counted (\`npm test\`: 4 passed)`,
      author: { kind: 'agent', id: null, sessionId },
    });
    const own = (await service.versions(caller, projectId, 'handoff')).current?.body ?? '';
    const carries = (body: string) =>
      body.includes(LEDGER_HEADING) &&
      body.includes('`src/quiet.ts` — Adding a helper that counts quiet lanes.') &&
      body.includes('`src/board.ts` — Using the helper on the board.');
    return carries(auto) && carries(own);
  }

  it('every handoff carries the ledger (and the mutant that drops it is caught)', async () => {
    const sessionId = await turn(QUALITY_DEFAULTS);
    expect(await handoffsCarryLedger(sessionId)).toBe(true);
    HANDOFF_RULES.ledgerInHandoff = false;
    try {
      const again = await turn(QUALITY_DEFAULTS);
      expect(await handoffsCarryLedger(again)).toBe(false);
    } finally {
      HANDOFF_RULES.ledgerInHandoff = true;
    }
  });

  it('under ExecPlan an agent’s handoff without Progress is refused, and the server’s own has one', async () => {
    const set = await t.request('PATCH', `/v1/code/projects/${projectId}/quality`, {
      token: TOKEN,
      body: { switches: { execPlan: true } },
    });
    expect(set.statusCode).toBe(200);
    const p = await principal();
    const service = new ProjectDocumentsService(
      documentsDb(t.built.services.db),
      p.org?.id ?? '',
      t.built.services.now,
    );
    const caller = callerOf(p, [projectId]);
    await expect(
      service.write(caller, {
        projectId,
        kind: 'handoff',
        body: '## Where I left off\n\nNo progress here.',
        author: { kind: 'agent', id: null, sessionId: 'exec-1' },
      }),
    ).rejects.toThrow(/Progress/);
    // A person's edit is never refused.
    await service.write(caller, {
      projectId,
      kind: 'handoff',
      body: 'A person’s note.',
      author: { kind: 'person', id: p.userId, sessionId: null },
    });
    await sessionEnded(service, caller, {
      projectId,
      sessionId: 'exec-2',
      lastText: 'Done: the board counts quiet lanes. Next the refresh.',
      openItems: ['the refresh interval'],
      changedPaths: [],
    });
    const body = (await service.versions(caller, projectId, 'handoff')).current?.body ?? '';
    expect(body).toMatch(
      /### Progress\n- \[x\] \S+: Done: the board counts quiet lanes\.\n- \[ \] the refresh interval/,
    );
    await t.request('PATCH', `/v1/code/projects/${projectId}/quality`, {
      token: TOKEN,
      body: { switches: { execPlan: null } },
    });
  });
  it('a handoff started from the last one carries this session’s ledger, never the old one', () => {
    const old = withLedger('## Where I left off\n\nBefore.', [
      { path: 'src/old.ts', op: 'modified', why: 'the last session', turnId: 't0' },
    ]);
    const body = withLedger(`${old}\n\n## Next\n\nMore.`, [
      { path: 'src/new.ts', op: 'created', why: 'this session', turnId: 't1' },
    ]);
    expect(body).toContain('`src/new.ts` — this session');
    expect(body).not.toContain('src/old.ts');
    expect(body).toContain('## Next');
    expect(body.split(LEDGER_HEADING)).toHaveLength(2);
  });

  it('the acceptance tools are offered and lent only while their switch is on', async () => {
    const refuse = () => Promise.reject(new Error('not reached'));
    const access: AcceptanceAccess = { list: refuse, markPassing: refuse, propose: refuse };
    const offered = async (switches: QualitySwitches) => {
      const clock = manualClock();
      const newId = countingIds(`o${randomBytes(3).toString('hex')}`);
      const model = scriptedModel([[{ type: 'text.delta', text: 'Nothing to do.' }, done('end_turn')]]);
      const runtime = createRuntime(
        fakePorts({ model, sessions: memorySessionStore(newId, clock), clock, newId }),
        PROFILE,
        {
          jsonSchemaOf,
          extraToolSets: [fileTools, createAcceptanceToolSet(access)],
          system: () => 'You are the agent.',
          quality: qualityHooks({ switches: () => Promise.resolve(switches) }),
        },
      );
      const session = await runtime.createSession({ projectId, title: 't', mode: 'bypass', ceiling: BYPASS });
      await runtime.runTurn(session.id, 'nothing', person(), new AbortController().signal);
      return {
        turn: model.requests[0]?.tools.map((spec) => spec.name) ?? [],
        lent: switchedOn(runtime.offeredTools(), switches).map((tool) => tool.name),
      };
    };
    const acceptanceTools = ['get_acceptance', 'mark_passing', 'propose_acceptance_change'];
    const off = await offered(QUALITY_ALL_OFF);
    expect(off.turn).toContain('Read');
    for (const name of acceptanceTools) {
      expect(off.turn).not.toContain(name);
      expect(off.lent).not.toContain(name);
    }
    const on = await offered({ ...QUALITY_ALL_OFF, acceptanceList: true });
    expect(on.turn).toEqual(expect.arrayContaining(acceptanceTools));
    expect(on.lent).toEqual(expect.arrayContaining(acceptanceTools));
  });
});

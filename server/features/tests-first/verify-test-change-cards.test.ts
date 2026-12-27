/**
 * The person's cards for a test change (round two, lane TESTS; A5.45; ./test-changes.ts through the lane's port,
 * server/features/quality/lanes/tests.ts) on a real local app (SQLite): `propose_test_change` files an approval card;
 * while it waits, or after the person declines it, the existing test stays read-only; once the PERSON approves it
 * through the Approvals route, edits to exactly its paths go through, in that session only; a card decided by anything
 * but a person (a trust policy, a grant, the clock) opens nothing. With the switch off the tool refuses (nothing is
 * read-only then). At the baseline arm the lane adds nothing: no starting-context part, and none of its five tools in
 * the server's tool sets (they are offered at the defaults).
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ledgerFor, type AgentSession, type ToolHostPort } from '@cuckcode/agent-runtime';
import { QUALITY_ALL_OFF, type PreToolCall } from '@cuckcode/agent-runtime/quality';
import { defineTool, type AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { ApprovalRequest } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { testModesSlot, testProtectFor } from '../quality/lanes/tests.ts';
import { serverToolSets } from '../tools/index.ts';
import { approvedPathsOf, personApproved, testChangeAccess, testChangeCards } from './test-changes.ts';

const TOKEN = randomBytes(24).toString('hex');

const sessionOf = (id: string, projectId: string): AgentSession => ({
  id,
  projectId,
  profile: 'code',
  mode: 'bypass',
  parentId: null,
  subagent: null,
  title: 'implementing',
  status: 'idle',
  ledger: ledgerFor(id, projectId, null, null),
  createdAt: 0,
  updatedAt: 0,
});

/** A host where every named file exists and git sees nothing new: an existing test, for test protection. */
const existingHost: ToolHostPort = {
  hello: () => Promise.reject(new Error('not used')),
  call: ((request: { readonly tool: string; readonly input: { readonly path?: string } }) =>
    Promise.resolve(
      request.tool === 'fs.stat'
        ? {
            ok: true,
            output: { path: request.input.path, kind: 'file', size: 1, mtimeMs: 0, etag: 'e', binary: false },
          }
        : {
            ok: true,
            output: { branch: 'main', head: 'h', upstream: null, ahead: 0, behind: 0, clean: true, files: [] },
          },
    )) as ToolHostPort['call'],
  setMode: () => Promise.resolve(),
  onPermissionRequest: () => () => undefined,
};

const WRITE: AnyAgentTool = {
  ...defineTool({
    name: 'put_file',
    description: 'Writes a file.',
    input: { '~standard': { version: 1, vendor: 'proof', validate: (value: unknown) => ({ value }) } },
    inputJsonSchema: { type: 'object' },
    readOnly: false,
    effect: 'edit',
    tier: 1,
    target: () => '',
    execute: () => Promise.resolve({ ok: true, value: null }),
  }),
  folder: 'proof',
};

const editOf = (session: AgentSession, file: string): PreToolCall => ({
  ports: fakePorts({ model: scriptedModel([]), toolHost: existingHost }),
  session,
  call: { id: 'c', name: 'put_file', input: { path: file } },
  tool: WRITE,
  task: 'Make the totals include tax',
  signal: new AbortController().signal,
});

describe('test change cards (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-test-changes-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'T', source: { kind: 'empty' } })).id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('only a card the person approved opens an existing test, and only its paths, in its session', async () => {
    const services = t.built.services;
    const principal = await localPrincipal(services.db, new Date());
    const session = sessionOf('5b6f0c1e-1111-4a4a-8a8a-000000000001', projectId);
    const other = sessionOf('5b6f0c1e-1111-4a4a-8a8a-000000000002', projectId);
    const protect = testProtectFor(services, principal);
    const signal = new AbortController().signal;

    const before = await protect.check(editOf(session, 'tests/totals.test.ts'));
    expect(before.allow).toBe(false);

    const cards = testChangeCards(services, principal);
    const proposed = await cards.propose(
      session,
      {
        paths: ['tests/totals.test.ts'],
        reason: 'it expects totals without tax; the request adds tax',
        change: 'expect 107',
      },
      signal,
    );
    if (!proposed.ok) throw new Error(proposed.reason);
    expect(proposed.card.status).toBe('pending');
    expect((await protect.check(editOf(session, 'tests/totals.test.ts'))).allow).toBe(false);

    const card = await call<ApprovalRequest>('GET', `/v1/approvals/${proposed.card.id}`);
    expect(card.tool).toBe('propose_test_change');
    const decided = await call<ApprovalRequest>('POST', `/v1/approvals/${card.id}/decision`, {
      actionId: 'approve',
      argsHash: card.argsHash,
    });
    expect(decided.status).toBe('approved');
    expect(decided.decision?.decidedBy.kind).toBe('user');
    expect(personApproved(decided)).toBe(true);
    // The same card decided by anything but a person opens nothing.
    for (const kind of ['policy', 'grant', 'expiry'] as const) {
      const decision = decided.decision;
      if (decision === null) throw new Error('no decision');
      expect(personApproved({ ...decided, decision: { ...decision, decidedBy: { kind, id: null, name: null } } })).toBe(
        false,
      );
    }
    if (decided.decision === null) throw new Error('no decision');
    const edited = { ...decided.decision, editedArgs: { paths: ['./tests/a.test.ts', 'tests\\b.test.ts'] } };
    expect(approvedPathsOf({ ...decided, decision: edited })).toEqual(['tests/a.test.ts', 'tests/b.test.ts']);

    expect((await protect.check(editOf(session, 'tests/totals.test.ts'))).allow).toBe(true);
    expect((await protect.check(editOf(session, 'tests/other.test.ts'))).allow).toBe(false);
    expect((await protect.check(editOf(other, 'tests/totals.test.ts'))).allow).toBe(false);
    expect((await cards.list(session, signal)).map((entry) => entry.status)).toEqual(['approved']);

    const declined = await cards.propose(
      session,
      {
        paths: ['tests/other.test.ts'],
        reason: 'it pins the old rounding, which the request changes',
        change: 'round up',
      },
      signal,
    );
    if (!declined.ok) throw new Error(declined.reason);
    const second = await call<ApprovalRequest>('GET', `/v1/approvals/${declined.card.id}`);
    await call('POST', `/v1/approvals/${second.id}/decision`, { actionId: 'reject', argsHash: second.argsHash });
    expect((await protect.check(editOf(session, 'tests/other.test.ts'))).allow).toBe(false);
    const listed = await cards.list(session, signal);
    expect(listed.map((entry) => entry.status).sort()).toEqual(['approved', 'declined']);
  });

  it('the tool refuses while test protection is off; the lane adds nothing to the starting context at baseline', async () => {
    const services = t.built.services;
    const principal = await localPrincipal(services.db, new Date());
    const session = sessionOf('5b6f0c1e-1111-4a4a-8a8a-000000000003', projectId);
    const signal = new AbortController().signal;
    const off = testChangeAccess(services, principal, () => Promise.resolve(false));
    const refused = await off.propose(
      session,
      { paths: ['tests/a.test.ts'], reason: 'a reason long enough', change: 'x' },
      signal,
    );
    expect(refused.ok).toBe(false);
    const part = await testModesSlot(services, principal).render({
      session,
      switches: QUALITY_ALL_OFF,
      reason: 'startup',
      signal,
    });
    expect(part).toBeNull();
    const claude = await testModesSlot(services, principal).render({
      session,
      switches: { ...QUALITY_ALL_OFF, testProtect: true, reproFirst: true },
      reason: 'startup',
      engine: 'claude-code',
      signal,
    });
    expect(claude).toBeNull();
  });

  it('at the baseline arm the server offers none of the lane’s tools; at the defaults it does', async () => {
    const services = t.built.services;
    const principal = await localPrincipal(services.db, new Date());
    const folders = (config: typeof services.config) =>
      serverToolSets({ ...services, config }, principal).map((set) => set.folder);
    expect(folders({ ...services.config, CUCK_QUALITY_ARM: 'baseline' })).not.toContain('test-guard');
    const { CUCK_QUALITY_ARM: _arm, ...unpinned } = services.config;
    expect(folders(unpinned as typeof services.config).filter((folder) => folder === 'test-guard')).toHaveLength(2);
  });
});

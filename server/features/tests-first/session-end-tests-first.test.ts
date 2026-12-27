/**
 * Tests-first mode and the session-end gate (backlog phase 6, verify-tests-first's "the check at the turn's end"): the
 * app runs a tests-first session's tests itself when its turn ends (./access.ts › testsFirstTurnEnded), but only for a
 * turn that ends `done`. The session-end gate sent a turn that wrote tests without running them back three times and
 * then ended it "not done", so the tests were never proven or shown to the person. With the mode on, the app's own
 * turn-end check is the change's check; with it off, the gate still asks for one. Likewise the done gate (switches
 * `defaultDone` and `stopGate`) sent the writing turn back because its new tests fail, which they must until approved:
 * while writing, the turn runs with `stopGate` off and the verifier only reports.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ledgerFor, type AgentSession, type Step } from '@cuckcode/agent-runtime';
import type { CodeSession, CodeTestsFirst } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { closeGateOf } from '../../../packages/agent-runtime/src/done/gate.ts';
import { harnessFilesFor } from '../knowledge/files.ts';
import { qualityHooksFor } from '../quality/wiring.ts';
import { sessionEndGate } from '../sessions/session-end.ts';
import { sessionVerifier } from '../sessions/session-verifier.ts';

const TOKEN = randomBytes(24).toString('hex');
const never = new AbortController().signal;

const write: Step = {
  kind: 'tool',
  index: 0,
  call: { id: 'c0', name: 'write_file', input: { path: 'src/math.test.ts', content: 'test' } },
  outcome: { ok: true, value: {} },
  decision: 'mode',
  durationMs: 1,
};

describe('a tests-first session’s writing turn is checked by the app at its end, not sent back by the end gates', () => {
  let t: TestServer;
  let root: string;

  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-tests-first-end-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('passes the "nothing checked" rule and closes nothing on red tests while writing; off, both hold again', async () => {
    const project = await call<{ id: string }>('POST', '/v1/code/projects', {
      name: 'Tests first end',
      source: { kind: 'sample' },
    });
    const created = await call<CodeSession>('POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'acceptEdits',
    });
    const session: AgentSession = {
      id: created.id,
      projectId: project.id,
      profile: 'code',
      mode: 'acceptEdits',
      parentId: null,
      subagent: null,
      title: '',
      status: 'idle',
      ledger: ledgerFor(created.id, project.id, null, null),
      createdAt: 0,
      updatedAt: 0,
    };
    const principal = await localPrincipal(t.built.services.db, new Date());
    const gate = sessionEndGate(t.built.services, principal);
    const verifier = () =>
      sessionVerifier(
        t.built.services,
        principal,
        session,
        'reply-1',
        null,
        harnessFilesFor(t.built.services, principal, project.id),
      );
    const switches = () => qualityHooksFor(t.built.services, principal).switches(session, never);
    const atStop = () =>
      gate.atStop({
        ports: {} as never,
        harness: undefined,
        session,
        task: '[P] write the tests',
        turnId: 'turn-1',
        steps: [write],
        changedPaths: ['src/math.test.ts'],
        lastText: 'Wrote the tests.',
        returns: 0,
        signal: never,
      });

    const on = await call<CodeTestsFirst>('PUT', `/v1/code/sessions/${created.id}/tests-first`, { on: true });
    expect(on.phase).toBe('writing');
    expect(await atStop()).toEqual({ verdict: 'pass' });
    const writing = await verifier();
    expect(writing).not.toBeNull();
    expect(closeGateOf(writing)).toBeNull();
    expect((await switches()).stopGate).toBe(false);

    // Negative control: the mode off, the same turn is sent back to check its change.
    await call<CodeTestsFirst>('PUT', `/v1/code/sessions/${created.id}/tests-first`, { on: false });
    expect(await atStop()).toMatchObject({ verdict: 'return', check: 'no check after the last edit' });
    expect(closeGateOf(await verifier())).not.toBeNull();
    expect((await switches()).stopGate).toBe(true);
  }, 60_000);
});

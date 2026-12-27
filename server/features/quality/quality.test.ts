/**
 * Round two's quality switches in local mode (A5.42; SQLite): a project starts on the tiered defaults, keeps its own
 * values (null puts one back), refuses an unknown switch; the session wiring resolves the same values; and the
 * starting context's composer adds nothing with every switch off, the quality rules with the defaults, and leaves a
 * failing or switched-off slot out. A benchmark arm wins over the project's values, without touching them.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ledgerFor, QUALITY_RULES_LABEL, type AgentSession } from '@cuckcode/agent-runtime';
import {
  QUALITY_ALL_OFF,
  QUALITY_DEFAULTS,
  QUALITY_ITEMS,
  type StartContextSlot,
} from '@cuckcode/agent-runtime/quality';
import type { CodeProjectQuality } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { composeStartContext, RULES_SLOT, startContextSections } from '../sessions/start-context.ts';
import { projectSwitches, qualityHooksFor } from './wiring.ts';

const TOKEN = randomBytes(24).toString('hex');

const session = (projectId: string): AgentSession => ({
  id: 's',
  projectId,
  profile: 'code',
  mode: 'ask',
  parentId: null,
  subagent: null,
  title: '',
  status: 'idle',
  ledger: ledgerFor('s', projectId, null, null),
  createdAt: 0,
  updatedAt: 0,
});

describe('quality switches (local mode, sqlite)', () => {
  let t: TestServer;
  let armed: TestServer;
  let root: string;
  let projectId: string;

  const call = async <T>(server: TestServer, method: string, url: string, body?: unknown) => {
    const response = await server.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };
  const principalOf = (server: TestServer) => localPrincipal(server.built.services.db, new Date());

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-quality-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>(t, 'POST', '/v1/code/projects', { name: 'Q', source: { kind: 'empty' } }))
      .id;
    armed = await testServer(
      { LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: path.join(root, 'armed'), CUCK_QUALITY_ARM: 'baseline' },
      LOCAL_MODULES,
    );
  });
  afterAll(async () => {
    await t.close();
    await armed.close();
    await rm(root, { recursive: true, force: true });
  });

  it('starts on the tiered defaults, keeps its own values, and null puts one back', async () => {
    const start = await call<CodeProjectQuality>(t, 'GET', `/v1/code/projects/${projectId}/quality`);
    expect(start.updatedAt).toBeNull();
    expect(start.arm).toBeNull();
    expect(start.canChange).toBe(true);
    expect(start.switches.map((entry) => entry.key)).toEqual(QUALITY_ITEMS.map((item) => item.key));
    expect(start.switches.every((entry) => entry.from === 'default' && entry.on === entry.defaultOn)).toBe(true);

    const set = await call<CodeProjectQuality>(t, 'PATCH', `/v1/code/projects/${projectId}/quality`, {
      switches: { recitation: false, syntaxGate: false },
    });
    const of = (view: CodeProjectQuality, key: string) => view.switches.find((entry) => entry.key === key);
    expect(of(set, 'recitation')).toMatchObject({ on: false, from: 'project' });
    expect(of(set, 'syntaxGate')).toMatchObject({ on: false, from: 'project' });
    expect(set.updatedAt).not.toBeNull();

    const principal = await principalOf(t);
    const switches = await projectSwitches(t.built.services, principal, projectId);
    expect(switches).toEqual({ ...QUALITY_DEFAULTS, recitation: false, syntaxGate: false });
    const hooks = qualityHooksFor(t.built.services, principal);
    expect(await hooks.switches(session(projectId), new AbortController().signal)).toEqual(switches);

    const back = await call<CodeProjectQuality>(t, 'PATCH', `/v1/code/projects/${projectId}/quality`, {
      switches: { recitation: null },
    });
    expect(of(back, 'recitation')).toMatchObject({ on: true, from: 'default' });
    expect(of(back, 'syntaxGate')).toMatchObject({ on: false, from: 'project' });
  });

  it('refuses an unknown switch and an empty change', async () => {
    const unknown = await t.request('PATCH', `/v1/code/projects/${projectId}/quality`, {
      token: TOKEN,
      body: { switches: { nope: true } },
    });
    expect(unknown.statusCode).toBe(400);
    const empty = await t.request('PATCH', `/v1/code/projects/${projectId}/quality`, {
      token: TOKEN,
      body: { switches: {} },
    });
    expect(empty.statusCode).toBe(400);
  });

  it('a benchmark arm wins over the project’s values and is named, never stored', async () => {
    const other = (
      await call<{ id: string }>(armed, 'POST', '/v1/code/projects', { name: 'A', source: { kind: 'empty' } })
    ).id;
    await call(armed, 'PATCH', `/v1/code/projects/${other}/quality`, { switches: { masking: true } });
    const view = await call<CodeProjectQuality>(armed, 'GET', `/v1/code/projects/${other}/quality`);
    expect(view.arm).toBe('baseline');
    expect(view.switches.every((entry) => !entry.on && entry.from === 'arm')).toBe(true);
    const principal = await principalOf(armed);
    expect(await projectSwitches(armed.built.services, principal, other)).toEqual(QUALITY_ALL_OFF);
    // The starting context of a session under the baseline arm is the one before round two plus the environment facts
    // (true under every arm, ../sessions/start-context.ts): no quality slot, no rules.
    const sections = await startContextSections(armed.built.services, principal)(
      session(other),
      new AbortController().signal,
    );
    expect(sections.map((section) => section.label)).toEqual(['Environment']);
    expect(sections.every((section) => section.kind === 'brief')).toBe(true);
  });

  it('the composer: nothing with every switch off, the rules with the defaults, a failing or off slot left out', async () => {
    const signal = new AbortController().signal;
    const failing: StartContextSlot = {
      id: 'plan',
      switch: 'sessionStart',
      render: () => Promise.reject(new Error('x')),
    };
    const off: StartContextSlot = {
      id: 'map',
      switch: 'sessionMap',
      render: () => Promise.resolve({ label: 'Map', text: 'should not show' }),
    };
    const handoff: StartContextSlot = {
      id: 'handoff',
      switch: 'sessionStart',
      render: () => Promise.resolve({ label: 'Where I left off', text: 'step 2' }),
    };
    const slots = [off, handoff, failing, RULES_SLOT];
    const none = await composeStartContext(slots, {
      session: session(projectId),
      switches: QUALITY_ALL_OFF,
      reason: 'startup',
      signal,
    });
    expect(none).toEqual([]);
    // The defaults with the map switched off: an off slot is left out (every switch is on by default).
    const parts = await composeStartContext(slots, {
      session: session(projectId),
      switches: { ...QUALITY_DEFAULTS, sessionMap: false },
      reason: 'compact',
      signal,
    });
    expect(parts.map((part) => [part.slot, part.label])).toEqual([
      ['rules', QUALITY_RULES_LABEL],
      ['handoff', 'Where I left off'],
    ]);
  });
});

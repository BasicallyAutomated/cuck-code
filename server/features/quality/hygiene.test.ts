/**
 * Lane HYGIENE's server half (A5.49; SQLite, local mode): the runner-output port follows the project's `runnerOutput`
 * switch and keeps a log in the session's scratch inside the project folder, at the path the session reads it by; the
 * session's tests port carries it and the turn's wiring attaches it as `RUNNER_OUTPUT`; the mutation-feedback loader
 * adds `feedback` only under `mutationFeedback`; the lane's wiring gives the property-tests stop gate.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ledgerFor, type AgentSession } from '@cuckcode/agent-runtime';
import { hostExtensionOf, RUNNER_OUTPUT } from '@cuckcode/agent-runtime/tools';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { openForCode } from '../code/workspace.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { sessionTestsPort } from '../lanes/tool-ports.ts';
import { sessionTestsWiring } from '../sessions/wiring.ts';
import { runnerOutputPort, withMutationFeedback } from './lanes/hygiene-ports.ts';
import { hygieneQuality } from './lanes/hygiene.ts';

const TOKEN = randomBytes(24).toString('hex');

const session = (projectId: string): AgentSession => ({
  id: 'hygiene-session',
  projectId,
  profile: 'code',
  mode: 'ask',
  parentId: null,
  subagent: null,
  title: '',
  status: 'idle',
  ledger: ledgerFor('hygiene-session', projectId, null, null),
  createdAt: 0,
  updatedAt: 0,
});

describe('lane HYGIENE on the server (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };
  const principal = () => localPrincipal(t.built.services.db, new Date());

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-hygiene-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'H', source: { kind: 'empty' } })).id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('runner output follows the switch, and a log lands in the session scratch inside the project', async () => {
    const services = t.built.services;
    const who = await principal();
    const port = runnerOutputPort(services, who);
    expect(await port.enabled(session(projectId))).toBe(true); // tier A: on by default
    await call('PATCH', `/v1/code/projects/${projectId}/quality`, { switches: { runnerOutput: false } });
    expect(await port.enabled(session(projectId))).toBe(false);
    await call('PATCH', `/v1/code/projects/${projectId}/quality`, { switches: { runnerOutput: null } });

    const relative = await port.saveLog(session(projectId), 'command', 'line one\nERROR it broke\n');
    expect(relative).toMatch(/\/scratch\/hygiene-session\/logs\/command-\d+-\d+\.log$/);
    const project = await withTenant(services.db, { userId: who.userId, orgId: who.org?.id ?? null }, (db) =>
      openForCode(db, services, who, projectId, 'read'),
    );
    expect(await readFile(path.join(project.dir, ...(relative ?? '').split('/')), 'utf8')).toBe(
      'line one\nERROR it broke\n',
    );
  });

  it('the session tests port carries it, and the turn wiring attaches it as RUNNER_OUTPUT', async () => {
    const tests = sessionTestsPort(t.built.services, await principal(), projectId);
    expect(tests.output).toBeDefined();
    const wiring = sessionTestsWiring(t.built.services, 'hygiene-session', tests);
    const ports = fakePorts({ model: scriptedModel([]) });
    expect(hostExtensionOf(ports, RUNNER_OUTPUT)).toBeNull();
    wiring.attach(ports);
    wiring.close();
    expect(hostExtensionOf(ports, RUNNER_OUTPUT)).toBe(tests.output);
  });

  it('mutation feedback is added to the definition only under its switch; the lane gives the property gate', async () => {
    const who = await principal();
    const definition = {
      projectId,
      version: 1,
      checks: [],
      required: [],
      mutation: { enabled: true, maxMutants: 4, timeoutMs: 1_000 },
      source: 'person' as const,
      updatedAt: 0,
    };
    const load = withMutationFeedback(t.built.services, who, () => Promise.resolve(definition));
    // On by default (every switch, 2026-11-27): the feedback is added.
    expect((await load(projectId))?.mutation).toEqual({ ...definition.mutation, feedback: true });
    await call('PATCH', `/v1/code/projects/${projectId}/quality`, { switches: { mutationFeedback: false } });
    expect(await load(projectId)).toBe(definition); // switched off: exactly as loaded
    await call('PATCH', `/v1/code/projects/${projectId}/quality`, { switches: { mutationFeedback: null } });

    const gates = hygieneQuality(t.built.services, who).stopGates ?? [];
    expect(gates.map((gate) => [gate.id, gate.switch])).toEqual([['property-tests', 'propertyTests']]);
  });
});

/**
 * In a Claude Code session's own crew (`byDefault`), a subagent its parent started with only `entry` (a ladder entry)
 * runs on this app's agent, where the ladder runs that entry's model, never as Claude Code on the account's default
 * model. Before: `parentDecides` counts a named model, a Claude Code choice or an escalation but not an entry, so the
 * start went to the project's Claude account and the entry was dropped silently. Through the real server (its database
 * and session store, local mode); the Claude engine is the `engineOf` seam, so no `claude` binary runs.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentRuntime, SubagentSpec, Turn } from '@cuckcode/agent-runtime';
import type { CodeSession } from '../../../src/api/contract/index.ts';
import { localPrincipal } from '../auth/local.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { crewOnClaudeCode, type CrewEngine } from './crew-on-claude-code.ts';
import { ownerOf } from './service.ts';
import { pgSessionStore } from './store.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('a Claude Code session’s crew: a start that names only a ladder entry', () => {
  let t: TestServer;
  let folder: string;
  let projectId: string;

  beforeAll(async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'cc-crew-entry-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: folder }, LOCAL_MODULES);
    const response = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Entry', source: { kind: 'empty' } },
    });
    expect(response.statusCode, response.body).toBe(200);
    projectId = response.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(folder, { recursive: true, force: true });
  });

  it('runs on this app’s agent (the entry’s model); one with nothing named still goes to Claude Code', async () => {
    const services = t.built.services;
    const principal = await localPrincipal(t.handle.db, t.now());
    const store = pgSessionStore({ services, owner: ownerOf(principal), newId: randomUUID });
    const started = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      token: TOKEN,
      body: { toolHost: 'server', permissionMode: 'ask', title: 'root' },
    });
    expect(started.statusCode, started.body).toBe(200);
    const root = await store.getSession(started.json<CodeSession>().id);
    if (root === null) throw new Error('no root session');

    const onAgent: string[] = [];
    const inner = {
      runTurn: (sessionId: string, input: string): Promise<Turn> => {
        onAgent.push(input);
        return Promise.resolve({
          id: randomUUID(),
          sessionId,
          status: 'done',
          input,
          steps: [],
          startedAt: 0,
          endedAt: 0,
          error: null,
        });
      },
    } as unknown as AgentRuntime;
    const toClaude: string[] = [];
    // The project's Claude account, as the seam: a turn that reaches it is recorded and ends there.
    const engineOf = (): Promise<CrewEngine> => {
      toClaude.push('asked');
      return Promise.resolve({ kind: 'refused', message: 'went to Claude Code' });
    };
    const crew = crewOnClaudeCode(services, principal, root, 'run-entry', inner, { byDefault: true, engineOf });
    const spec = (extra: Partial<SubagentSpec> & { readonly entry?: string }): SubagentSpec => ({
      role: 'designer',
      title: 'Option F',
      task: 'a logo',
      budget: { maxCostUsd: null, maxSteps: null, maxWallMs: null },
      mode: 'ask',
      lane: null,
      tier: null,
      ...extra,
    });
    const subagent = (subagentSpec: SubagentSpec) =>
      store.createSession({
        projectId,
        profile: 'code',
        mode: 'ask',
        title: 'helper',
        parentId: root.id,
        subagent: subagentSpec,
      });
    const io = { emit: () => undefined, askPerson: () => Promise.resolve('deny' as const) } as unknown as Parameters<
      AgentRuntime['runTurn']
    >[2];

    const named = await crew.runTurn(
      (await subagent(spec({ entry: 'claude-opus-5-5' }))).id,
      'named entry',
      io,
      new AbortController().signal,
    );
    expect({ status: named.status, error: named.error, onAgent: [...onAgent], toClaude: [...toClaude] }).toEqual({
      status: 'done',
      error: null,
      onAgent: ['named entry'],
      toClaude: [],
    });

    // Nothing named: a Claude Code session's crew keeps Claude Code as its default.
    const unnamed = await crew.runTurn((await subagent(spec({}))).id, 'unnamed', io, new AbortController().signal);
    expect(unnamed.error).toBe('went to Claude Code');
    expect(onAgent).toEqual(['named entry']);
    expect(toClaude).toEqual(['asked']);
  });
});

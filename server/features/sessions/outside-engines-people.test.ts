/**
 * Accounts phase 5 (2026-12-01): the
 * outside engines run their own program on this machine as the app's user, with tools of their own (Claude Code's
 * Bash, Codex's shell), and nothing confines them in a local session. So a person who is not an admin never gets one
 * here: on the real routes (SQLite), Alice (not an admin) in her own project is refused 403 with the reason when she
 * puts her session on Claude Code or on another harness, opens it in its terminal (Claude Code's or this app's CLI on
 * this machine), or starts Claude Code's Ultrareview; a turn that would run on one is refused the same way
 * (`refuseOutsideEngine`), and her crew's subagents run on this app's own agent (sandboxed), never on Claude Code. The
 * first person's choices are as before.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CodeSession } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import type { AgentRuntime, AgentSession } from '@cuckcode/agent-runtime';
import { addOrg, addPerson, personHeaders, personPrincipal } from '../../test/people.ts';
import { localPrincipal } from '../auth/local.ts';
import { crewOnClaudeCode } from './crew-on-claude-code.ts';
import { OUTSIDE_ENGINE_REFUSED, refuseOutsideEngine } from './outside-engines.ts';

type Who = 'alice' | 'owner';

describe('outside engines are an admin’s on this machine (accounts phase 5)', () => {
  let t: TestServer;
  let root: string;
  let alice: { readonly id: string; readonly org: string };
  const sessions = {} as Record<Who, CodeSession>;

  const as = (who: Who) =>
    who === 'owner' ? { token: t.local.accessToken } : { headers: personHeaders(alice.id, alice.org) };
  const send = (who: Who, method: string, url: string, body?: unknown): Promise<LightMyRequestResponse> =>
    t.request(method, url, { ...as(who), ...(body === undefined ? {} : { body }) });
  const messageOf = (response: LightMyRequestResponse): string =>
    response.json<{ error?: { message?: string } }>().error?.message ?? '';

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-engines-people-'));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    const org = await addOrg(t.handle.db, 'Alice (personal)', true);
    alice = { id: await addPerson(t.handle.db, { name: 'Alice', orgs: [{ orgId: org, role: 'owner' }] }), org };
    for (const who of ['alice', 'owner'] as const) {
      const project = (
        await send(who, 'POST', '/v1/code/projects', { name: `${who}-engines`, source: { kind: 'empty' } })
      ).json<CodeProject>();
      const made = await send(who, 'POST', `/v1/code/projects/${project.id}/sessions`, {
        toolHost: 'server',
        permissionMode: 'ask',
        title: `${who}'s`,
      });
      expect(made.statusCode, made.body).toBe(200);
      sessions[who] = made.json<CodeSession>();
    }
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('Alice may not put her session on Claude Code or on another harness: 403 with the reason', async () => {
    const id = sessions.alice.id;
    for (const body of [
      { peer: null, claudeCode: true },
      { peer: null, harness: 'claude-code' },
      { peer: null, harness: 'codex' },
    ]) {
      const refused = await send('alice', 'PATCH', `/v1/code/sessions/${id}/runs-on`, body);
      expect(refused.statusCode, `${JSON.stringify(body)}: ${refused.body}`).toBe(403);
      expect(messageOf(refused)).toMatch(/^Only this app’s admins run an outside engine/);
    }
    // Back to this app's own agent is hers to choose.
    const own = await send('alice', 'PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, harness: 'cuck-code' });
    expect(own.statusCode, own.body).toBe(200);
  });

  it('Alice may not open her session in its terminal, nor start Ultrareview: 403 with the reason', async () => {
    const id = sessions.alice.id;
    const terminal = await send('alice', 'POST', `/v1/code/sessions/${id}/terminal`, { cols: 80, rows: 24 });
    if (terminal.statusCode === 200) await send('alice', 'DELETE', `/v1/code/sessions/${id}/terminal`);
    expect(terminal.statusCode, terminal.body).toBe(403);
    expect(messageOf(terminal)).toMatch(/^Only this app’s admins run an outside engine/);
    const review = await send('alice', 'POST', `/v1/code/sessions/${id}/ultrareview`, {});
    expect(review.statusCode, review.body).toBe(403);
    expect(messageOf(review)).toMatch(/^Only this app’s admins run an outside engine/);
  });

  it('a turn on an outside engine is refused her, and her crew stays on this app’s agent', async () => {
    const hers = await personPrincipal(t.handle.db, alice.id, t.now(), alice.org);
    const owner = await localPrincipal(t.handle.db, t.now());
    expect(() => {
      refuseOutsideEngine(hers);
    }).toThrow(OUTSIDE_ENGINE_REFUSED);
    expect(() => {
      refuseOutsideEngine(owner);
    }).not.toThrow();
    const inner = { runTurn: () => Promise.reject(new Error('not run')) } as unknown as AgentRuntime;
    const root = { id: sessions.alice.id } as unknown as AgentSession;
    expect(crewOnClaudeCode(t.built.services, hers, root, 'run-key', inner)).toBe(inner);
    expect(crewOnClaudeCode(t.built.services, owner, root, 'run-key', inner)).not.toBe(inner);
  });

  it('the first person’s session goes on Claude Code as before', async () => {
    const id = sessions.owner.id;
    const on = await send('owner', 'PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    expect(on.statusCode, on.body).toBe(200);
    const off = await send('owner', 'PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: false });
    expect(off.statusCode, off.body).toBe(200);
  });
});

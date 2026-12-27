/**
 * verify-ai-accounts, subscription half, part two (A4e.5 with an API key, 2026-11-17 reading: accounts
 * per project AND per person): a person's own Anthropic key assigned to project
 * P for person X runs Claude Code there as THAT key only, in that account's own folder; person Y on P with no
 * assignment of their own is refused; the key never reaches another project's run, a transcript, the ledger, an API
 * answer, this process's output, the disk or the database in the clear; and a subscription's sign-in state is Claude
 * Code's own answer under the account's folder. The REAL server, tenancy and database; scripted stand-in binaries; no
 * vendor key and no vendor call. The first part is ../engines/verify-ai-accounts-subscription.test.ts.
 *
 * Every check returns its failures and runs on the real code (none) and under a MUTANT (some).
 *
 * Local mode (SQLite, L.4): the assignment routes for the one person (their own key per project, an organisation's key
 * refused, the CLI's key for an assigned project only, a key from the environment never assignable). The engine runs
 * join local mode with the engines (L.9).
 */
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount, ClaudeAccountAssignment, ClaudeSignInState } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ENV_ACCOUNT_IDS } from './env-accounts.ts';

describe('verify-ai-accounts (a Claude Code account on an API key, local mode on SQLite)', () => {
  let t: TestServer;
  let root: string;
  const KEY = ['zk', 'local', Math.random().toString(36).slice(2, 14)].join('_');
  const ENV_KEY = `sk-ant-api03-${'e'.repeat(40)}`;
  const call = (method: string, url: string, body?: unknown) =>
    t.request(method, url, body === undefined ? {} : { body });

  beforeAll(async () => {
    root = join(tmpdir(), `cc-claude-key-local-${String(process.pid)}-${Math.random().toString(36).slice(2, 8)}`);
    t = await testServer({ PROJECTS_ROOT: root, ANTHROPIC_API_KEY: ENV_KEY });
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('the person’s own key per project; an organisation’s key and an environment key refused; the CLI key only there', async () => {
    const own = (
      await call('POST', '/v1/ai-accounts', { label: 'mine', vendor: 'anthropic', scope: 'person', secret: KEY })
    ).json<AiAccount>();
    const org = (
      await call('POST', '/v1/ai-accounts', {
        label: 'org',
        vendor: 'anthropic',
        scope: 'organization',
        secret: `sk-ant-api03-${'o'.repeat(40)}`,
      })
    ).json<AiAccount>();
    const project = async (name: string) =>
      (await call('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).json<{ id: string }>().id;
    const p1 = await project('P1');
    const p2 = await project('P2');
    // Unassigned: nothing, and no key for the CLI (strict: never another account).
    expect((await call('GET', `/v1/ai-claude-accounts/${p1}`)).json<ClaudeAccountAssignment>().account).toBeNull();
    expect((await call('POST', `/v1/ai-claude-accounts/${p1}/key`)).statusCode).toBe(409);
    const set = await call('PUT', `/v1/ai-claude-accounts/${p1}`, { accountId: own.id });
    expect(set.statusCode, set.body).toBe(200);
    expect(set.json<ClaudeAccountAssignment>().account).toEqual({ id: own.id, label: 'mine', kind: 'api-key' });
    expect((await call('PUT', `/v1/ai-claude-accounts/${p2}`, { accountId: org.id })).statusCode).toBe(400);
    // The environment's key is held in memory: it has no row to assign.
    expect(
      (await call('PUT', `/v1/ai-claude-accounts/${p2}`, { accountId: ENV_ACCOUNT_IDS.anthropic })).statusCode,
    ).toBe(404);
    const key = await call('POST', `/v1/ai-claude-accounts/${p1}/key`);
    expect(key.statusCode, key.body).toBe(200);
    expect(key.json<{ key: string; accountId: string }>().accountId).toBe(own.id);
    expect(key.json<{ key: string }>().key === KEY).toBe(true);
    expect((await call('POST', `/v1/ai-claude-accounts/${p2}/key`)).statusCode).toBe(409);
    // A key has nothing to sign in.
    expect((await call('GET', `/v1/ai-claude-sign-ins/${own.id}`)).json<ClaudeSignInState>().state).toBe('api-key');
  });
});

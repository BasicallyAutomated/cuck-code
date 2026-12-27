/**
 * Proof (2026-12-09, `pick-api-key-accounts-per-harness`): the person's
 * own Anthropic API key is a Claude Code account a chat may pick beside their subscriptions, through the REAL server
 * (its routes, ../engines/run.ts) and the scripted stand-in `claude` (../engines/testing/stand-in-claude.ts), no vendor.
 * P1's account is the subscription X; the project neither bills the key nor continues on the API.
 *
 *   - the chat's account list offers the key (after the subscriptions), by its name, with no secret in it;
 *   - picked, the next turn runs Claude Code on the key: ANTHROPIC_API_KEY is in its environment (the stand-in answers
 *     "as api-key"), never X's sign-in; the key is written nowhere in the account's folders;
 *   - a run that prints its credential (`LEAK`) has it scrubbed from everything the person sees;
 *   - another person's key or an OpenAI key is still refused (the control: the same pick of a key that is not theirs).
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AiAccount,
  CodeSession,
  GetCodeSessionClaudeAccountsResult,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';

const TURN_MS = 30_000;

/** Every file under `dir` (its text), for a search for the key. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [readFileSync(path, 'utf8')];
  });
}

describe('a Claude Code chat runs on the person’s own Anthropic key when they pick it', () => {
  let world: World;
  let base = '';
  let bin = '';
  const secret = ['sk', 'ant', 'api03', randomBytes(20).toString('hex')].join('-');
  let key: AiAccount;

  const call = async (method: string, url: string, body?: unknown) => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${world.alice.accessToken}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, text: await response.text() };
  };
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const answer = await call(method, url, body);
    if (answer.status !== 200) throw new Error(`${method} ${url}: ${String(answer.status)} ${answer.text}`);
    return JSON.parse(answer.text) as T;
  };
  /** One reply's events (a refusal before it starts is its error). */
  const turn = async (sessionId: string, content: string): Promise<StreamEvent[]> => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
      signal: AbortSignal.timeout(TURN_MS),
    });
    const text = await response.text();
    if (response.status !== 200) throw new Error(`send: ${String(response.status)} ${text}`);
    return text
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)) as StreamEvent);
  };
  const textOf = (events: readonly StreamEvent[]): string =>
    events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  const newChat = async (): Promise<string> => {
    const id = (
      await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p1}/sessions`, { toolHost: 'server' })
    ).id;
    await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  const pick = (sessionId: string, accountId: string) =>
    call('PATCH', `/v1/code/sessions/${sessionId}`, { claudeAccountId: accountId });

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'claude-key-pick-bin-')));
    const claude = await standInBinary(bin, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off', MEMORY_LEARN_QUIET_MS: '600000' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    key = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'acct-ClaudeKey',
      vendor: 'anthropic',
      scope: 'person',
      secret,
    });
  }, 120_000);
  afterAll(async () => {
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  it('offers the key beside the subscriptions, by its name and with no secret', async () => {
    const chat = await newChat();
    const answer = await call('GET', `/v1/code/sessions/${chat}/claude-accounts`);
    expect(answer.text).not.toContain(secret);
    const list = JSON.parse(answer.text) as GetCodeSessionClaudeAccountsResult;
    expect(list.project?.id).toBe(world.x.id);
    expect(list.accounts.map((account) => account.label)).toEqual(['acct-X', 'acct-Y', 'acct-ClaudeKey']);
    expect(list.accounts.at(-1)).toMatchObject({ id: key.id, kind: 'api-key', state: 'active' });
  });

  it('picked, the chat’s Claude Code runs on the key in its environment only, and the key is shown nowhere', async () => {
    const chat = await newChat();
    expect((await pick(chat, key.id)).status).toBe(200);
    const events = await turn(chat, 'hello key');
    expect(textOf(events)).toContain('echo: hello key (as api-key)');
    const folders = await ensureAccountFolders(world.accountsRoot, world.actor.orgId, key.id);
    const seen = JSON.parse(readFileSync(join(folders.config, 'seen.json'), 'utf8')) as {
      readonly variables: readonly string[];
      readonly signedInAs: string | null;
    };
    expect(seen.variables).toContain('ANTHROPIC_API_KEY');
    expect(seen.signedInAs).toBe('api-key');
    for (const text of [...filesUnder(folders.config), ...filesUnder(folders.home)]) expect(text).not.toContain(secret);
    // A run that prints its credential: scrubbed from the reply, its error and the saved chat.
    const leaked = await turn(chat, 'LEAK');
    expect(JSON.stringify(leaked)).not.toContain(secret);
    expect((await call('GET', `/v1/code/sessions/${chat}/messages`)).text).not.toContain(secret);
  }, 120_000);

  it('control: an OpenAI key or an unknown id is still not a Claude Code account', async () => {
    const chat = await newChat();
    expect((await pick(chat, world.key.id)).status).toBe(400);
    expect((await pick(chat, '7d0e9b0a-1c2f-4e3a-8b5d-6f7a8b9c0d1e')).status).toBe(400);
  });
});

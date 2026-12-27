/**
 * Proof (2026-12-24, Coursework Main): a Claude account whose login had expired was removed and added again. Its resume rows went with it
 * (`on delete cascade`), so the chat's conversation, whole on this server in the removed account's folder, was not
 * found: a Resend started a fresh one from a summary, and a plain message went on in none, or in an old copy.
 * Through the REAL server and the scripted stand-in `claude` (`HISTORY` answers what its conversation remembers).
 *
 *   A  NEXT MESSAGE  after the account is removed and added again, the chat goes on in its own conversation
 *   B  RESEND        the same with a rewind, while another account still holds an older copy: exact, never a summary
 *   C  PICKER        Session settings lists a removed account's conversation as available, and continues it
 *   D  CLEAR         a cleared chat never gets its old conversation back this way
 *
 * Negative control: A, B and C fail on the code before this change (8daae020a).
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AiAccount,
  CodeSession,
  CursorPage,
  ListCodeSessionClaudeConversationsResult,
  Message,
  RewindCodeSessionResult,
} from '../../../src/api/contract/index.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary, standInSignIn } from '../engines/testing/stand-ins.ts';
import { fakeToken, makeWorld, type World } from '../engines/testing/world.ts';
import { REWOUND_FRESH_TEXT } from './on-claude-code.ts';

describe('a chat whose Claude account was removed and added again', () => {
  let world: World;
  let bin = '';

  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const answer = await world.http<T>(world.alice, method, url, body);
    if (answer.status !== 200) throw new Error(`${method} ${url}: ${String(answer.status)} ${answer.raw}`);
    return answer.json;
  };
  /** Sends `content` and answers the reply's words (the stream is read to its end). */
  const send = async (sessionId: string, content: string): Promise<string> => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const response = await world.t.request('POST', `/v1/code/sessions/${sessionId}/messages`, {
      token: world.alice.accessToken,
      body: { clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content },
    });
    return response.body
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)) as { type: string; delta?: string })
      .flatMap((event) => (event.type === 'message.delta' ? [event.delta ?? ''] : []))
      .join('');
  };
  const signedIn = async (label: string): Promise<AiAccount> => {
    const account = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label,
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'person',
    });
    const folders = await ensureAccountFolders(world.accountsRoot, world.actor.orgId, account.id);
    await standInSignIn(folders.config, label, fakeToken());
    return account;
  };
  const pick = (sessionId: string, account: AiAccount) =>
    ok('PATCH', `/v1/code/sessions/${sessionId}`, { claudeAccountId: account.id });
  const chatOn = async (account: AiAccount): Promise<string> => {
    const { id } = await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p1}/sessions`, {
      toolHost: 'server',
    });
    await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    await pick(id, account);
    return id;
  };
  /** The account removed and added again under its name (a new account to the app), picked for the chat. */
  const addAgain = async (sessionId: string, account: AiAccount): Promise<AiAccount> => {
    await ok('DELETE', `/v1/ai-accounts/${account.id}`);
    const again = await signedIn(account.label);
    await pick(sessionId, again);
    return again;
  };

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'claude-readded-bin-')));
    world = await makeWorld({
      CLAUDE_CODE_BINARY: await standInBinary(bin, 'claude'),
      LOCAL_SANDBOX: 'off',
      MEMORY_LEARN_QUIET_MS: '600000',
    });
  }, 120_000);
  afterAll(async () => {
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  it('A: its next message goes on in its own conversation', async () => {
    const account = await signedIn('acct-A');
    const chat = await chatOn(account);
    for (const words of ['one', 'two']) expect(await send(chat, words)).toContain(`echo: ${words}`);
    await addAgain(chat, account);
    expect(await send(chat, 'HISTORY')).toContain('history: one / two (as acct-A)');
    // And the turn after resumes it as usual.
    expect(await send(chat, 'HISTORY')).toContain('history: one / two / HISTORY (as acct-A)');
  }, 120_000);

  it('B: a resend continues it exactly, though another account holds an older copy', async () => {
    const account = await signedIn('acct-B');
    const chat = await chatOn(account);
    await send(chat, 'one');
    await pick(chat, world.y);
    await send(chat, 'two');
    await pick(chat, account);
    for (const words of ['three', 'four']) await send(chat, words);
    await addAgain(chat, account);
    const asked = (await ok<CursorPage<Message>>('GET', `/v1/code/sessions/${chat}/messages?limit=50`)).data.find(
      (message) => message.role === 'user' && message.content === 'four',
    );
    const rewound = await ok<RewindCodeSessionResult>(
      'POST',
      `/v1/code/sessions/${chat}/messages/${asked?.id ?? ''}/rewind`,
      {},
    );
    expect(rewound.continues).toBe('exact');
    const said = await send(chat, 'HISTORY');
    expect(said).not.toContain(REWOUND_FRESH_TEXT);
    expect(said).toContain('history: one / two / three (as acct-B)');
  }, 120_000);

  it('C: Session settings lists its conversation as available, and continues it', async () => {
    const account = await signedIn('acct-C');
    const chat = await chatOn(account);
    for (const words of ['one', 'two']) await send(chat, words);
    await addAgain(chat, account);
    const url = `/v1/code/sessions/${chat}/claude-conversations`;
    const [listed] = (await ok<ListCodeSessionClaudeConversationsResult>('GET', url)).conversations;
    expect(listed?.available).toBe(true);
    const after = await ok<ListCodeSessionClaudeConversationsResult>('POST', url, {
      engineSessionId: listed?.engineSessionId,
    });
    expect(after.conversations.find((each) => each.current)?.engineSessionId).toBe(listed?.engineSessionId);
    expect(await send(chat, 'HISTORY')).toContain('history: one / two (as acct-C)');
  }, 120_000);

  it('D: a cleared chat stays cleared', async () => {
    const account = await signedIn('acct-D');
    const chat = await chatOn(account);
    await send(chat, 'one');
    await ok('POST', `/v1/code/sessions/${chat}/clear`, {});
    await addAgain(chat, account);
    expect(await send(chat, 'HISTORY')).toContain('history: none');
  }, 120_000);
});

/**
 * Proof (2026-11-29): a chat's own Claude account,
 * through the REAL server (its SQLite database, its routes, its sessions, ../engines/run.ts) and the scripted stand-in
 * `claude` (../engines/testing/stand-in-claude.ts: `HISTORY` answers what the conversation it resumed remembers), no
 * vendor key. P1's account is X; the person also has Y.
 *
 *   A  a chat runs as X; the person picks Y; the next turn runs as Y (Y's sign-in folder, `--resume` of the SAME
 *      conversation, which remembers the turn on X: copied, X's file kept); back to the project's account, X resumes
 *      the newer conversation (the turn on Y is in it)
 *   B  a chat with no pick follows the project's assignment (P1 → X, P2 → Y), whatever another chat picked
 *   C  a pick the person cannot use is refused when it is made (an organisation's OpenAI key, an unknown id), and a
 *      picked account that can no longer run (revoked) refuses the turn, naming it; nothing ran as another account
 *   D  the list: subscriptions first, the project's account, the pick; then the person's own Anthropic key
 *      (2026-12-09; until then only where the project already let Claude Code bill it)
 *   E  a conversation that cannot be carried (its file gone) starts fresh as the new account, saying so in the reply;
 *      one Claude Code refuses to resume under the new account starts fresh too instead of failing
 *   F  an account out of usage ends the reply `model_unavailable`, and the list says it is out and the others active
 *      (what the reply's action offers)
 *
 * Negative control in the file: E's first chat is A's switch with the carry made impossible, and HISTORY then
 * remembers nothing (A's history is the carry's doing, not the stand-in's); B's chat with no pick is the control for
 * A's pick. By mutation (see the lane's report): `chatEngineFor` ignoring the pick fails A, B and C; `resumePlan`
 * resuming the account's own older conversation fails A's way back.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AiAccount,
  CodeProject,
  CodeSession,
  CodeSessionRunsOn,
  GetCodeSessionClaudeAccountsResult,
  GetCodeSessionClaudeCodeResult,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary, standInSignIn } from '../engines/testing/stand-ins.ts';
import { fakeToken, makeWorld, type World } from '../engines/testing/world.ts';
import { freshConversationText } from './on-claude-code.ts';

const TURN_MS = 30_000;

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

interface Seen {
  readonly configDir: string;
  readonly signedInAs: string | null;
  readonly resume: string | null;
}

describe('a chat runs on the Claude account the person picked for it', () => {
  let world: World;
  let base = '';
  let bin = '';

  const fetchJson = async (method: string, url: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${world.alice.accessToken}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, json: text === '' ? null : (JSON.parse(text) as unknown) };
  };
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const answer = await fetchJson(method, url, body);
    if (answer.status !== 200)
      throw new Error(`${method} ${url}: ${String(answer.status)} ${JSON.stringify(answer.json)}`);
    return answer.json as T;
  };
  /** One reply, read as its stream arrives; a refusal before it starts is its error. */
  const send = (sessionId: string, content: string): Reply => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const events: StreamEvent[] = [];
    const done = (async () => {
      const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
      });
      if (response.body === null) throw new Error(`send: ${String(response.status)}`);
      if (response.status !== 200) {
        const body = JSON.parse(await response.text()) as {
          readonly error?: Extract<StreamEvent, { type: 'message.error' }>['error'];
        };
        if (body.error !== undefined) events.push({ type: 'message.error', messageId: runKey, error: body.error });
        return;
      }
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)) as StreamEvent);
          newline = buffer.indexOf('\n');
        }
      }
    })();
    return { events, done };
  };
  const turn = async (sessionId: string, content: string): Promise<Reply> => {
    const reply = send(sessionId, content);
    await Promise.race([
      reply.done,
      new Promise((_, fail) => {
        setTimeout(() => {
          fail(new Error('the reply did not end'));
        }, TURN_MS).unref();
      }),
    ]);
    return reply;
  };
  const textOf = (reply: Reply): string =>
    reply.events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  const errorOf = (reply: Reply) =>
    reply.events.flatMap((event) => (event.type === 'message.error' ? [event.error] : []))[0] ?? null;
  const newSession = async (projectId: string): Promise<string> => {
    const id = (await ok<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, { toolHost: 'server' })).id;
    await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  const newProject = async (name: string, accountId: string): Promise<string> => {
    const id = (await ok<CodeProject>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).id;
    await ok('PUT', `/v1/ai-claude-accounts/${id}`, { accountId });
    return id;
  };
  const pick = (sessionId: string, accountId: string | null) =>
    fetchJson('PATCH', `/v1/code/sessions/${sessionId}`, { claudeAccountId: accountId });
  const accountsOf = (sessionId: string) =>
    ok<GetCodeSessionClaudeAccountsResult>('GET', `/v1/code/sessions/${sessionId}/claude-accounts`);
  const configOf = async (account: { readonly id: string }): Promise<string> =>
    (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, account.id)).config;
  const seenAs = async (account: { readonly id: string }): Promise<Seen> =>
    JSON.parse(readFileSync(join(await configOf(account), 'seen.json'), 'utf8')) as Seen;
  /** The session's Claude Code conversation, as its own read names it. */
  const conversationOf = async (sessionId: string): Promise<string> =>
    (await ok<GetCodeSessionClaudeCodeResult>('GET', `/v1/code/sessions/${sessionId}/claude-code`)).engineSessionId;
  /** The transcript files named `<id>.jsonl` under an account's config folder. */
  const transcriptsOf = async (account: { readonly id: string }, id: string): Promise<string[]> => {
    const projects = join(await configOf(account), 'projects');
    if (!existsSync(projects)) return [];
    return readdirSync(projects).flatMap((folder) =>
      existsSync(join(projects, folder, `${id}.jsonl`)) ? [join(projects, folder, `${id}.jsonl`)] : [],
    );
  };
  const subscription = async (label: string): Promise<AiAccount> => {
    const account = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label,
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'person',
    });
    await standInSignIn(await configOf(account), label, fakeToken());
    return account;
  };

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'claude-chat-account-bin-')));
    const claude = await standInBinary(bin, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off', MEMORY_LEARN_QUIET_MS: '600000' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
  }, 120_000);

  afterAll(async () => {
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  it('A: picked Y, the next turn runs as Y and resumes the same conversation; back on X, X has the newer one', async () => {
    const chat = await newSession(world.projects.p1);
    const first = await turn(chat, 'alpha one');
    expect(errorOf(first)).toBeNull();
    expect(textOf(first)).toContain('echo: alpha one (as acct-X)');
    expect((await seenAs(world.x)).resume).toBeNull();
    const conversation = await conversationOf(chat);

    // The pick is saved on the session (every device reads it) and the header follows it.
    expect((await pick(chat, world.y.id)).status).toBe(200);
    expect((await ok<CodeSession>('GET', `/v1/code/sessions/${chat}`)).claudeAccountId).toBe(world.y.id);
    const runsOn = await ok<CodeSessionRunsOn>('GET', `/v1/code/sessions/${chat}/runs-on`);
    expect(runsOn.engine).toMatchObject({ kind: 'claude-code', account: { id: world.y.id, label: 'acct-Y' } });

    const second = await turn(chat, 'HISTORY');
    expect(errorOf(second)).toBeNull();
    // As Y, from Y's own sign-in folder, resuming the conversation the turn on X had: it remembers "alpha one".
    expect(textOf(second)).toContain('history: alpha one (as acct-Y)');
    expect(textOf(second)).not.toContain(freshConversationText('acct-Y'));
    const onY = await seenAs(world.y);
    expect(onY.configDir).toBe(await configOf(world.y));
    expect(onY.signedInAs).toBe('acct-Y');
    expect(onY.resume).toBe(conversation);
    // Copied, not moved: X keeps its own file of the conversation.
    expect(await transcriptsOf(world.x, conversation)).toHaveLength(1);
    expect(await transcriptsOf(world.y, conversation)).toHaveLength(1);

    // Back to the project's account: X resumes the NEWER conversation (it has Y's turn), not its own older copy.
    expect((await pick(chat, null)).status).toBe(200);
    const third = await turn(chat, 'HISTORY');
    expect(errorOf(third)).toBeNull();
    expect(textOf(third)).toContain('history: alpha one / HISTORY (as acct-X)');
    expect((await seenAs(world.x)).resume).toBe(conversation);
  }, 120_000);

  it('B: a chat with no pick follows the project’s account, whatever another chat picked', async () => {
    const picked = await newSession(world.projects.p1);
    expect((await pick(picked, world.y.id)).status).toBe(200);
    const plain = await newSession(world.projects.p1);
    expect(textOf(await turn(plain, 'beta two'))).toContain('echo: beta two (as acct-X)');
    expect((await accountsOf(plain)).picked).toBeNull();
    const other = await newSession(world.projects.p2);
    expect(textOf(await turn(other, 'gamma three'))).toContain('echo: gamma three (as acct-Y)');
    // The picked chat in the same project runs as its pick.
    expect(textOf(await turn(picked, 'delta four'))).toContain('echo: delta four (as acct-Y)');
  }, 120_000);

  it('C: a pick the person cannot use is refused, and a picked account that cannot run refuses the turn', async () => {
    const chat = await newSession(world.projects.p1);
    // An organisation's OpenAI-compatible key is never a Claude account; an unknown id is not either.
    expect((await pick(chat, world.key.id)).status).toBe(400);
    expect((await pick(chat, '7d0e9b0a-1c2f-4e3a-8b5d-6f7a8b9c0d1e')).status).toBe(400);
    expect((await accountsOf(chat)).picked).toBeNull();

    // A subscription of the person's, picked, then revoked: the turn is refused, naming it; nothing runs as X.
    const spare = await subscription('acct-Spare');
    expect((await pick(chat, spare.id)).status).toBe(200);
    await ok('PATCH', `/v1/ai-accounts/${spare.id}`, { revoked: true });
    const before = readFileSync(join(await configOf(world.x), 'seen.json'), 'utf8');
    const refused = await turn(chat, 'epsilon five');
    expect(errorOf(refused)?.message).toContain('acct-Spare');
    expect(textOf(refused)).not.toContain('epsilon five');
    expect(readFileSync(join(await configOf(world.x), 'seen.json'), 'utf8')).toBe(before);
    const runsOn = await ok<CodeSessionRunsOn>('GET', `/v1/code/sessions/${chat}/runs-on`);
    expect(runsOn.engine.kind).toBe('refused');
    // The revoked account is no longer offered; the project's account still is the default.
    const list = await accountsOf(chat);
    expect(list.accounts.map((account) => account.id)).not.toContain(spare.id);
    expect(list.project?.id).toBe(world.x.id);
  }, 120_000);

  it('D: subscriptions first, then the person’s own Anthropic key, whatever the project bills', async () => {
    const key = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'acct-OwnKey',
      vendor: 'anthropic',
      scope: 'person',
      secret: ['sk', 'ant', 'api03', randomBytes(16).toString('hex')].join('-'),
    });
    const project = await newProject('P-key', world.x.id);
    const chat = await newSession(project);
    const ids = async () => (await accountsOf(chat)).accounts.map((account) => account.id);
    const list = await accountsOf(chat);
    expect(list.project).toMatchObject({ id: world.x.id, label: 'acct-X', kind: 'claude-subscription' });
    expect(list.picked).toBeNull();
    expect(list.accounts.slice(0, 2).map((account) => account.label)).toEqual(['acct-X', 'acct-Y']);
    // 2026-12-09: the person's own Anthropic key is a Claude Code account too, after the subscriptions, with no
    // pool naming it and no (../sessions/verify-claude-code-key-pick.test.ts runs a turn on it).
    expect((await ids()).at(-1)).toBe(key.id);
    expect((await accountsOf(chat)).accounts.at(-1)).toMatchObject({ kind: 'api-key', label: 'acct-OwnKey' });
    expect((await pick(chat, key.id)).status).toBe(200);
    expect((await accountsOf(chat)).picked).toBe(key.id);
    // A project whose own Claude account IS the key offers it, and so does one with neither.
    const onKey = await newSession(await newProject('P-on-key', key.id));
    expect((await accountsOf(onKey)).accounts.map((account) => account.id)).toContain(key.id);
    const elsewhere = await newSession(world.projects.p1);
    expect((await accountsOf(elsewhere)).accounts.map((account) => account.id)).toContain(key.id);
  }, 120_000);

  it('E: a conversation that cannot come along starts fresh as the new account, and says so', async () => {
    const lost = await subscription('acct-Lost');
    // Its file gone from X (the control for A: the same switch, the carry made impossible).
    const chat = await newSession(world.projects.p1);
    expect(textOf(await turn(chat, 'zeta six'))).toContain('echo: zeta six (as acct-X)');
    const gone = await conversationOf(chat);
    for (const file of await transcriptsOf(world.x, gone)) rmSync(file);
    expect((await pick(chat, lost.id)).status).toBe(200);
    const fresh = await turn(chat, 'HISTORY');
    expect(errorOf(fresh)).toBeNull();
    expect(textOf(fresh)).toContain(freshConversationText('acct-Lost'));
    expect(textOf(fresh)).toContain('history: none (as acct-Lost)');
    expect((await seenAs(lost)).resume).toBeNull();

    // Claude Code will not resume it under the new account (2.1.330's organisation refusal): fresh, not failed.
    const other = await newSession(world.projects.p1);
    expect(textOf(await turn(other, 'eta seven'))).toContain('echo: eta seven (as acct-X)');
    const marker = join(await configOf(world.y), 'refuse-resume');
    writeFileSync(marker, '');
    try {
      expect((await pick(other, world.y.id)).status).toBe(200);
      const retried = await turn(other, 'HISTORY');
      expect(errorOf(retried)).toBeNull();
      expect(textOf(retried)).toContain(freshConversationText('acct-Y'));
      expect(textOf(retried)).toContain('history: none (as acct-Y)');
      expect((await seenAs(world.y)).resume).toBeNull();
    } finally {
      rmSync(marker, { force: true });
    }
  }, 120_000);

  it('F: an account out of usage ends the reply model_unavailable, and the list says it is out', async () => {
    const tired = await subscription('acct-Tired');
    const chat = await newSession(await newProject('P-out', tired.id));
    const reset = Math.floor(Date.now() / 1000) + 2 * 3600;
    writeFileSync(join(await configOf(tired), 'usage-limit'), String(reset));
    const out = await turn(chat, 'theta eight');
    expect(errorOf(out)?.code).toBe('model_unavailable');
    expect(textOf(out)).toContain('Claude account acct-Tired ran out');
    const list = await accountsOf(chat);
    expect(list.project).toMatchObject({ id: tired.id, state: 'out' });
    expect(list.project?.until).not.toBeNull();
    // What "Switch this chat to …" offers: the first other active account, and the switch then runs there.
    const next = list.accounts.find((account) => account.state === 'active' && account.id !== tired.id);
    expect(next?.label).toBe('acct-X');
    expect((await pick(chat, next?.id ?? null)).status).toBe(200);
    expect(textOf(await turn(chat, 'iota nine'))).toContain('echo: iota nine (as acct-X)');
  }, 120_000);
});

/**
 * Proof (backlog `account-picks-follow-fork-and-codex`): a Codex chat picks which of the person's Codex accounts it
 * runs as. Codex only ever speaks to OpenAI, so there is ONE platform (`openai-compatible`) with the person's ChatGPT
 * plan and OpenAI key(s) under it, as the app's agent has one pick per platform. Through the real server and the
 * scripted stand-in `codex`.
 *
 *   - the chat's picker lists the platform with both accounts, by name, nothing picked;
 *   - control: with no pick the plan runs it (a flat price wins);
 *   - picked the key: "Runs on" names the key; dropped, the plan again;
 *   - a pick that is not one of the Codex accounts (a Fireworks key) is refused, naming the ones it may be.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AiAccount,
  CodeSession,
  CodeSessionRunsOn,
  GetCodeSessionAccountPicksResult,
} from '../../../src/api/contract/index.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';

describe('a Codex chat runs as the account the person picked for it', () => {
  let world: World;
  let base = '';
  let scratch = '';
  let plan: AiAccount;
  let key: AiAccount;
  let fireworks: AiAccount;
  let chat = '';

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
  const pick = (accountId: string | null, vendor = 'openai-compatible') =>
    call('PATCH', `/v1/code/sessions/${chat}`, { accountPick: { harness: 'codex', vendor, accountId } });
  const runsOnAccount = async (): Promise<string | null> => {
    const engine = (await ok<CodeSessionRunsOn>('GET', `/v1/code/sessions/${chat}/runs-on`)).engine;
    return engine.kind === 'harness' ? engine.account.label : null;
  };

  beforeAll(async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'codex-picks-')));
    const codex = await standInBinary(scratch, 'codex');
    world = await makeWorld({ CODEX_BINARY: codex, CODEX_DATA_DIR: join(scratch, '.codex'), LOCAL_SANDBOX: 'off' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    plan = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'gpt-plan',
      kind: 'chatgpt-subscription',
      vendor: 'openai-compatible',
      scope: 'person',
    });
    const folders = await ensureAccountFolders(world.accountsRoot, world.actor.orgId, plan.id);
    writeFileSync(join(folders.config, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', stand_in: true }));
    key = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'openai-key',
      vendor: 'openai-compatible',
      scope: 'person',
      secret: `sk-${randomBytes(20).toString('hex')}`,
    });
    fireworks = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'acct-FW',
      vendor: 'fireworks',
      scope: 'person',
      secret: `fw_${randomBytes(20).toString('hex')}`,
    });
    chat = (await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p3}/sessions`, { toolHost: 'server' }))
      .id;
    await ok('PATCH', `/v1/code/sessions/${chat}/runs-on`, { peer: null, harness: 'codex' });
  }, 120_000);
  afterAll(async () => {
    await world.close();
    rmSync(scratch, { recursive: true, force: true });
  });

  it('lists the one platform Codex speaks to with its accounts, nothing picked', async () => {
    const view = await ok<GetCodeSessionAccountPicksResult>('GET', `/v1/code/sessions/${chat}/account-picks`);
    expect(view.harness).toBe('codex');
    expect(
      view.platforms.map((platform) => [platform.vendor, platform.accounts.map((a) => a.label), platform.picked]),
    ).toEqual([['openai-compatible', ['gpt-plan', 'openai-key'], null]]);
  });

  it('control: no pick runs on the plan; picked the key it runs on the key; dropped, the plan again', async () => {
    expect(await runsOnAccount()).toBe('gpt-plan');
    expect((await pick(key.id)).status).toBe(200);
    expect(await runsOnAccount()).toBe('openai-key');
    expect((await pick(null)).status).toBe(200);
    expect(await runsOnAccount()).toBe('gpt-plan');
    expect(plan.id).not.toBe(key.id);
  });

  it('refuses a pick that is not a Codex account, naming the ones it may be', async () => {
    const wrong = await pick(fireworks.id);
    expect(wrong.status).toBe(400);
    expect((JSON.parse(wrong.text) as { error: { message: string } }).error.message).toContain(
      '"gpt-plan", "openai-key"',
    );
  });
});

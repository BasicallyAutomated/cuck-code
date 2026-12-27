/**
 * Proof (2026-12-09, `pick-api-key-accounts-per-harness`), through the REAL
 * server (its routes, ../sessions/account-picks.ts, ./opencode/runtime.ts, ../engines/run.ts) and the scripted stand-in
 * `opencode serve` (../engines/testing/stand-in-opencode.ts: it writes the provider settings it was given), no vendor.
 * The person has two OpenAI-compatible keys (acct-K, the project's pool; acct-K2 on another server) and a Fireworks key.
 *
 *   - the chat's picker lists each platform OpenCode takes with its accounts, by name, nothing picked;
 *   - control: with no pick, the model list has both platforms' models and the turn runs as acct-K (the pool's);
 *   - picking acct-K2 for its platform: the chat runs on it ALONE (the run's provider is K2's server, its own OpenCode
 *     folder), and its model list is K2's platform's models only, each noted by K2;
 *   - a pick that is not that platform's account (the Fireworks key for OpenAI) is refused, naming the ones it may be.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AiAccount,
  CodeSession,
  CodeSessionRunsOn,
  GetCodeSessionAccountPicksResult,
} from '../../../src/api/contract/index.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { makeOpenCodeFixture } from './opencode/testing/fixture.ts';

const TURN_MS = 30_000;
const OTHER_BASE = 'https://other.example.com/v1';

describe('an OpenCode chat runs on the accounts the person ticked for it, one per platform', () => {
  let world: World;
  let base = '';
  let scratch = '';
  let second: AiAccount;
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
  const turn = async (content: string): Promise<string> => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const response = await fetch(`${base}/v1/code/sessions/${chat}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
      signal: AbortSignal.timeout(TURN_MS),
    });
    const text = await response.text();
    if (response.status !== 200) throw new Error(`send: ${String(response.status)} ${text}`);
    return text;
  };
  const pick = (vendor: string, accountId: string | null) =>
    call('PATCH', `/v1/code/sessions/${chat}`, { accountPick: { harness: 'opencode', vendor, accountId } });
  const runsOn = () => ok<CodeSessionRunsOn>('GET', `/v1/code/sessions/${chat}/runs-on`);
  /** What the stand-in was started with for the chat's newest turn. */
  const seen = async () => {
    const dir = await folderOfProject(world.t.built.services, world.projects.p4);
    if (dir === null) throw new Error('no folder');
    return JSON.parse(readFileSync(join(dir, 'seen-opencode.json'), 'utf8')) as {
      readonly dataHome: string;
      readonly provider: { readonly cuck?: { readonly options?: { readonly baseURL?: string } } } | null;
    };
  };

  beforeAll(async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'opencode-picks-')));
    const fixture = await makeOpenCodeFixture(scratch);
    const opencode = await standInBinary(scratch, 'opencode');
    world = await makeWorld({ OPENCODE_BINARY: opencode, OPENCODE_DATA_DIR: fixture.dataDir, LOCAL_SANDBOX: 'off' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    second = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'acct-K2',
      vendor: 'openai-compatible',
      scope: 'person',
      secret: `zq_${randomBytes(20).toString('hex')}`,
      baseUrl: OTHER_BASE,
    });
    fireworks = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'acct-FW',
      vendor: 'fireworks',
      scope: 'person',
      secret: `fw_${randomBytes(20).toString('hex')}`,
    });
    chat = (await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p4}/sessions`, { toolHost: 'server' }))
      .id;
    await ok('PATCH', `/v1/code/sessions/${chat}/runs-on`, { peer: null, harness: 'opencode' });
  }, 120_000);
  afterAll(async () => {
    await world.close();
    rmSync(scratch, { recursive: true, force: true });
  });

  it('lists each platform OpenCode takes with its accounts, nothing picked', async () => {
    const view = await ok<GetCodeSessionAccountPicksResult>('GET', `/v1/code/sessions/${chat}/account-picks`);
    expect(view.harness).toBe('opencode');
    expect(
      view.platforms.map((platform) => [platform.vendor, platform.accounts.map((a) => a.label), platform.picked]),
    ).toEqual([
      ['openai-compatible', ['acct-K', 'acct-K2'], null],
      ['fireworks', ['acct-FW'], null],
    ]);
  });

  it('control: with no pick both platforms’ models are offered and the turn runs as the pool’s account', async () => {
    const engine = (await runsOn()).engine;
    if (engine.kind !== 'harness') throw new Error(`not on OpenCode: ${engine.kind}`);
    expect(engine.account.label).toBe('acct-K');
    expect(engine.models.some((model) => model.id.startsWith('openai/'))).toBe(true);
    expect(engine.models.some((model) => model.id.startsWith('fireworks/'))).toBe(true);
    expect(await turn('hello pool')).toContain('hello pool');
    expect((await seen()).provider?.cuck?.options?.baseURL).toBe('https://models.example.com/v1');
  });

  it('picked K2: the chat runs on it alone and its model list is K2’s platform’s', async () => {
    expect((await pick('openai-compatible', second.id)).status).toBe(200);
    const view = await ok<GetCodeSessionAccountPicksResult>('GET', `/v1/code/sessions/${chat}/account-picks`);
    expect(view.platforms.find((platform) => platform.vendor === 'openai-compatible')?.picked).toBe(second.id);
    const engine = (await runsOn()).engine;
    if (engine.kind !== 'harness') throw new Error(`not on OpenCode: ${engine.kind}`);
    expect(engine.account).toEqual({ id: second.id, label: 'acct-K2' });
    expect(engine.models.length).toBeGreaterThan(0);
    expect(engine.models.every((model) => model.id.startsWith('openai/') && model.note === 'acct-K2')).toBe(true);
    expect(await turn('hello picked')).toContain('hello picked');
    const run = await seen();
    expect(run.provider?.cuck?.options?.baseURL).toBe(OTHER_BASE);
    expect(run.dataHome).toBe(join(world.accountsRoot, world.actor.orgId, second.id, 'opencode', 'data'));
  });

  it('refuses a pick that is not that platform’s account, naming the ones it may be', async () => {
    const wrong = await pick('openai-compatible', fireworks.id);
    expect(wrong.status).toBe(400);
    expect((JSON.parse(wrong.text) as { error: { message: string } }).error.message).toContain('"acct-K", "acct-K2"');
    // Dropped: every account again.
    expect((await pick('openai-compatible', null)).status).toBe(200);
    const engine = (await runsOn()).engine;
    expect(engine.kind === 'harness' && engine.models.some((model) => model.id.startsWith('fireworks/'))).toBe(true);
  });
});

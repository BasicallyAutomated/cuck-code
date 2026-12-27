/**
 * Codex's sign-in through a proxied terminal (the Codex harness's `terminal` method), on the real server with the
 * stand-in `codex` (which prints the real 0.171.0's device-code screen, word for word, and signs its CODEX_HOME in
 * once "the person" has entered the code):
 *
 *  - the screen's link, its one-time code and its stages are read as Codex prints them (and a real failure is one);
 *  - the terminal runs Codex's own `codex login --device-auth` in the account's own CODEX_HOME: the card goes from the
 *    link and code to signed in, and Codex's own `codex login status` says so after (before: not signed in, the
 *    negative control); a sign-out signs it out again;
 *  - nothing is typed back (there is no code to paste), an OpenAI key has nothing to sign in, and another account's
 *    terminal is not found.
 */
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount } from '../../../../src/api/contract/index.ts';
import { HttpError } from '../../../core/errors.ts';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { sealingKey } from '../../accounts/context.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../auth/local.ts';
import { enginesRoot } from '../../engines/accounts.ts';
import { accountFolders } from '../../engines/sign-in.ts';
import { standInBinary } from '../../engines/testing/stand-ins.ts';
import { CODEX_SIGN_IN_TERMINAL } from './sign-in.ts';
import { CodexSignInScreen } from './sign-in-screen.ts';
import type { HarnessAsker } from '../registry.ts';

const REAL_SCREEN =
  'Follow these steps to sign in with ChatGPT using device code authorization:\n\n' +
  '1. Open this link in your browser and sign in to your account\n   \u001b[94mhttps://auth.openai.com/codex/device\u001b[0m\n\n' +
  '2. Enter this one-time code \u001b[90m(expires in 15 minutes)\u001b[0m\n   \u001b[94mQZ7K-M2PRW\u001b[0m\n\n' +
  'Continue only if you started this login in Codex. If a website or another person gave you this code, cancel.\n';

describe('Codex’s sign-in screen', () => {
  it('reads the link and the code, then the sign-in', () => {
    const screen = new CodexSignInScreen('sign-in');
    screen.write(REAL_SCREEN.slice(0, 120));
    expect(screen.stage).toBe('starting');
    screen.write(REAL_SCREEN.slice(120));
    expect(screen.stage).toBe('waiting-for-code');
    expect(screen.url).toBe('https://auth.openai.com/codex/device');
    expect(screen.deviceCode).toBe('QZ7K-M2PRW');
    screen.write('Successfully logged in\n');
    screen.exit(0);
    expect(screen.stage).toBe('signed-in');
  });

  it('a device code that expired is a failure; words with hyphens are not a code (controls)', () => {
    const screen = new CodexSignInScreen('sign-in');
    screen.write(REAL_SCREEN);
    screen.write('Error logging in with device code: This device code has expired.\n');
    expect(screen.stage).toBe('failed');
    const words = new CodexSignInScreen('sign-in');
    words.write('2. Enter this one-time code (expires in 15 minutes)\n');
    expect(words.deviceCode).toBeNull();
  });
});

describe('Codex’s sign-in terminal', () => {
  let t: TestServer;
  let scratch: string;
  let asker: HarnessAsker;
  let plan: AiAccount;
  let key: AiAccount;

  const poll = async (accountId: string, terminalId: string, until: (stage: string) => boolean) => {
    for (let i = 0; i < 100; i += 1) {
      const progress = await CODEX_SIGN_IN_TERMINAL.progress(asker, accountId, terminalId);
      if (until(progress.stage)) return progress;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return CODEX_SIGN_IN_TERMINAL.progress(asker, accountId, terminalId);
  };

  beforeAll(async () => {
    scratch = await mkdtemp(path.join(tmpdir(), 'codex-sign-in-'));
    const codex = await standInBinary(scratch, 'codex', { STAND_IN_CODEX_LOGIN_MS: '1500' });
    t = await testServer({ PROJECTS_ROOT: path.join(scratch, 'projects'), CODEX_BINARY: codex });
    const services = t.built.services;
    asker = {
      services,
      env: { db: t.handle.db, key: sealingKey(services), now: () => t.now() },
      actor: { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' },
    };
    const create = async (body: unknown) => {
      const res = await t.request('POST', '/v1/ai-accounts', { body });
      expect(res.statusCode, res.body).toBe(200);
      return res.json<AiAccount>();
    };
    plan = await create({
      label: 'gpt-plan',
      kind: 'chatgpt-subscription',
      vendor: 'openai-compatible',
      scope: 'person',
    });
    key = await create({
      label: 'oai-key',
      vendor: 'openai-compatible',
      scope: 'person',
      secret: 'zq_0123456789abcdef0123',
    });
  }, 120_000);
  afterAll(async () => {
    await t.close();
    await rm(scratch, { recursive: true, force: true });
  });

  it('signs a ChatGPT plan in with Codex’s own device-code login, in its own CODEX_HOME', async () => {
    expect((await CODEX_SIGN_IN_TERMINAL.state(asker, plan.id)).state).toBe('not-signed-in');
    const view = await CODEX_SIGN_IN_TERMINAL.open(asker, plan.id, { action: 'sign-in', cols: 100, rows: 30 });
    const waiting = await poll(plan.id, view.id, (stage) => stage !== 'starting');
    expect(waiting).toMatchObject({
      stage: 'waiting-for-code',
      url: 'https://auth.openai.com/codex/device',
      deviceCode: 'STND-1234',
      promptSeen: false,
    });
    // Nothing is typed back: the code is entered on OpenAI's page.
    await expect(
      CODEX_SIGN_IN_TERMINAL.sendCode(asker, plan.id, view.id, { code: 'STND-1234' }),
    ).rejects.toBeInstanceOf(HttpError);
    const done = await poll(plan.id, view.id, (stage) => stage === 'signed-in' || stage === 'failed');
    expect(done.stage).toBe('signed-in');
    const home = accountFolders(enginesRoot(t.built.services), LOCAL_ORG_ID, plan.id).config;
    expect(existsSync(path.join(home, 'auth.json'))).toBe(true);
    const state = await CODEX_SIGN_IN_TERMINAL.state(asker, plan.id);
    expect(state).toMatchObject({ harness: 'codex', state: 'signed-in', configFolder: home });
    expect(state.signInCommand).toContain('login --device-auth');
    await CODEX_SIGN_IN_TERMINAL.close(asker, plan.id, view.id).catch(() => undefined);
  });

  it('signs it out with Codex’s own logout', async () => {
    const view = await CODEX_SIGN_IN_TERMINAL.open(asker, plan.id, { action: 'sign-out', cols: 100, rows: 30 });
    const done = await poll(plan.id, view.id, (stage) => stage === 'signed-out' || stage === 'failed');
    expect(done.stage).toBe('signed-out');
    expect((await CODEX_SIGN_IN_TERMINAL.state(asker, plan.id)).state).toBe('not-signed-in');
  });

  it('an OpenAI key has nothing to sign in, and another account’s terminal is not found', async () => {
    expect((await CODEX_SIGN_IN_TERMINAL.state(asker, key.id)).state).toBe('api-key');
    await expect(
      CODEX_SIGN_IN_TERMINAL.open(asker, key.id, { action: 'sign-in', cols: 100, rows: 30 }),
    ).rejects.toMatchObject({
      code: 'validation',
    });
    const view = await CODEX_SIGN_IN_TERMINAL.open(asker, plan.id, { action: 'sign-in', cols: 100, rows: 30 });
    await expect(CODEX_SIGN_IN_TERMINAL.progress(asker, key.id, view.id)).rejects.toMatchObject({ code: 'not_found' });
    await CODEX_SIGN_IN_TERMINAL.close(asker, plan.id, view.id).catch(() => undefined);
  });
});

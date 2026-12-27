/**
 * The agent in the Code tab against the REAL server (A2.3): the code walk's stack (server/features/code/walk-server.ts:
 * the server, Postgres, a real runner and the coding image's sandbox, the sample project) with ONE thing replaced, the
 * model vendor (./code.agent-real.vendor.ts, an OpenAI-compatible stand-in on loopback). The spec configures it as a
 * person would: an AI account with its key, the organisation's pool, the coder chain on that model.
 *
 *  - a turn end to end: the person asks, the model asks to read src/math.ts, the server's tool host reads it in the
 *    sandbox, the model sees the file and answers with what it read; the answer shows in the transcript, and the
 *    vendor got the account's key in its header;
 *  - negative control: the vendor down, the same ask reports the failure in the transcript (never an empty reply).
 *
 * It runs only under ./code.agent-real.config.ts (CODE_AGENT_REAL=1; the mock e2e suites skip it):
 *   DATABASE_URL=<superuser url> pnpm exec playwright test -c tests/e2e/code.agent-real.config.ts
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { paths } from '../../src/app/route-paths.ts';
import { en } from '../../src/copy/en/index.ts';
import { WALK_STATE } from './code-walk/playwright.config.ts';
import { startStandInVendor, type StandInVendor, type VendorTurn } from './code.agent-real.vendor.ts';

interface WalkState {
  readonly url: string;
  readonly account: { readonly email: string; readonly password: string };
  readonly project: { readonly id: string; readonly name: string };
}

const KEY = 'sk-stand-in-0123456789abcdef';
const copy = en.code;
const fill = (template: string, values: Readonly<Record<string, string>>): string =>
  template.replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);

/** The model: read src/math.ts, then say which line it returns (so the answer can only come from the real file). */
function script(turn: VendorTurn) {
  if (turn.results === 0) return { calls: [{ name: 'read_file', args: { path: 'src/math.ts' } }] };
  const returned = /return ([^;\\]+);/u.exec(turn.resultTexts[0] ?? '')?.[1] ?? 'nothing';
  return { text: `I read src/math.ts: subtract returns ${returned}.` };
}

async function api(
  walk: WalkState,
  token: string | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  const response = await fetch(`${walk.url}${path}`, {
    method,
    headers: {
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${String(response.status)} ${text}`);
  return text === '' ? null : (JSON.parse(text) as unknown);
}

async function openAgent(page: Page, walk: WalkState): Promise<void> {
  // L.11: no sign-in pages; the app opens as its one local person.
  // eslint-disable-next-line restrict/e2e-navigation -- no scenario fixture here: the walk runs on the real server, not the mock (the next expectation waits for the app)
  await page.goto(paths.home());
  const accept = page.getByRole('button', { name: en.ui.acceptTerms.accept });
  if (
    await accept.waitFor({ timeout: 15_000 }).then(
      () => true,
      () => false,
    )
  )
    await accept.click();
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await nav.getByRole('link', { name: en.shell.routes.code }).click();
  await page.getByRole('button', { name: fill(copy.projects.open, { name: walk.project.name }) }).click();
  await expect(page.locator('h1')).toHaveText(walk.project.name);
  const show = page.getByRole('button', { name: copy.workspace.showAgent });
  if ((await show.count()) > 0) await show.click();
  await expect(page.getByRole('textbox', { name: copy.agent.composer.cuck })).toBeEnabled({ timeout: 60_000 });
}

async function ask(page: Page, text: string): Promise<void> {
  await page.getByRole('textbox', { name: copy.agent.composer.cuck }).fill(text);
  await page.keyboard.press('Enter');
}

test.describe('the agent against the real server, a stand-in vendor (A2.3)', () => {
  test.skip(process.env['CODE_AGENT_REAL'] !== '1', 'needs the real server: tests/e2e/code.agent-real.config.ts');
  test.describe.configure({ mode: 'serial' });
  let vendor: StandInVendor;
  let walk: WalkState;

  test.beforeAll(async () => {
    vendor = await startStandInVendor(script);
    walk = JSON.parse(readFileSync(WALK_STATE, 'utf8')) as WalkState;
    const signIn = (await api(walk, null, 'POST', '/v1/auth/sign-in', walk.account)) as {
      tokens: { accessToken: string };
    };
    const token = signIn.tokens.accessToken;
    const account = (await api(walk, token, 'POST', '/v1/ai-accounts', {
      label: 'Stand-in model',
      vendor: 'openai-compatible',
      scope: 'organization',
      secret: KEY,
      baseUrl: vendor.baseUrl,
    })) as { id: string };
    await api(walk, token, 'PUT', '/v1/ai-pools', {
      level: 'organization',
      ownerId: null,
      accountIds: [account.id],
      borrowFrom: null,
    });
    await api(walk, token, 'PUT', '/v1/models/chains', {
      role: 'coder',
      featureKey: null,
      // A self-hosted OpenAI-compatible model of the shipped catalogue (`local/default` was removed 2026-12-13).
      entries: [{ modelId: 'openai/qwen3.8-27b', requires: ['tools'] }],
    });
  });

  test.afterAll(async () => {
    await vendor.close();
  });

  test('a turn end to end: the model reads src/math.ts in the sandbox and answers with what it read', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await openAgent(page, walk);
    await ask(page, 'what does subtract return?');
    const chat = page.getByRole('region', { name: copy.agent.transcript });
    await expect(chat).toContainText('I read src/math.ts: subtract returns a - b.', { timeout: 90_000 });
    await expect(page.getByRole('textbox', { name: copy.agent.composer.cuck })).toBeEnabled();
    expect(vendor.requests.length).toBe(2);
    expect(vendor.requests.every((request) => request.authorization === `Bearer ${KEY}`)).toBe(true);
    expect(vendor.requests[1]?.resultTexts.join('\n')).toContain('return a - b');
  });

  test('negative control: the vendor down, the turn reports the failure (never an empty reply)', async ({ page }) => {
    test.setTimeout(180_000);
    await vendor.down();
    try {
      await openAgent(page, walk);
      const before = vendor.requests.length;
      await ask(page, 'and what does add return?');
      const chat = page.getByRole('region', { name: copy.agent.transcript });
      const reason = en.chatSurface.message.turnFailed.split('{reason}')[0] ?? en.chatSurface.message.turnFailed;
      await expect(chat.getByText(reason.trim(), { exact: false })).toBeVisible({ timeout: 90_000 });
      await expect(page.getByRole('textbox', { name: copy.agent.composer.cuck })).toBeEnabled();
      expect(vendor.requests.length).toBe(before);
    } finally {
      await vendor.up();
    }
  });
});

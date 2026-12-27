/**
 * verify-chat-billing (A1c.4's owed wiring, L.4's remains): the local app's chat pays for every reply through the AI
 * accounts, and the environment's accounts remember their limits and show in the per-account report.
 *
 * The REAL engine (server/main.ts, the desktop app's environment, a fresh SQLite file in a fresh app folder, the
 * environment's Anthropic and Fireworks keys) answers every request; one stand-in vendor on 127.0.0.1 speaks both the
 * Messages API's and the Chat Completions API's streaming events (`Echo: <the message>`), and answers 429 for any key
 * it is told is limited. (A saved Anthropic account may not point at plain http, so the second payer is the
 * environment's Fireworks account, whose base URL the environment sets.)
 *
 *   1. a fresh install's app default pool names the environment's accounts (L.22, cc350), and a chat reply is paid
 *      by the Anthropic one: one ledger row, feature `chat`, naming that account, its hop answering;
 *   2. the environment's account is in the per-account report like a stored account, with its request;
 *   3. the Anthropic key is rate-limited: the reply still comes, from the next model of the SAME tier on the pool's
 *      Fireworks account, and the row records the rate-limit hop first and the answering one last;
 *   4. the limit is remembered: the Anthropic account is listed as limited, its usage meter shows the limit, both
 *      environment accounts are in the report, and the next reply never asks the vendor with the limited key;
 *   5. an empty pool: the reply ends with the typed refusal a session gets ("No account can pay for this work."),
 *      nothing reaches the vendor, and the ledger has the parked row.
 *
 * A reply is a turn of the chat's agent (./agent.ts): the stand-in answers its first call with plain text, so the turn
 * ends there and every reply is one call.
 *
 * Mutant: the chat's agent paid off the chat's payer (the session's own port, `chatBillingSeam.viaGateway`, started by
 * ./testing/chat-billing-child.ts) is caught: replies come, but no row is the chat's and the refusal is not typed.
 *
 * Child processes, never this process, for the engine. The file vault is used, so no keychain is touched.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AccountReport,
  AiAccount,
  AiAccountUsage,
  AiPool,
  Conversation,
  LedgerPage,
  LedgerRow,
} from '../../../src/api/contract/index.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';

const SERVER_ROOT = join(import.meta.dirname, '..', '..');
const MAIN = join(SERVER_ROOT, 'main.ts');
const CHILD = join(import.meta.dirname, 'testing', 'chat-billing-child.ts');
const ENV_ID = ENV_ACCOUNT_IDS.anthropic;
const FW_ID = ENV_ACCOUNT_IDS.fireworks;

const ENV_KEY = `sk-ant-api03-env-${randomBytes(12).toString('hex')}`;
const FW_KEY = `fw-env-${randomBytes(12).toString('hex')}`;

/** The stand-in vendor: who called with which key, and which keys it answers 429 for. */
interface StandIn {
  readonly url: string;
  readonly calls: string[];
  readonly limited: Set<string>;
  close(): Promise<void>;
}

async function standIn(): Promise<StandIn> {
  const calls: string[] = [];
  const limited = new Set<string>();
  const handler = (request: IncomingMessage, response: ServerResponse): void => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString('utf8')));
    request.on('end', () => {
      // The engine asks a vendor for its model list at start (core/llm/live-catalogue.ts): this stand-in has none
      // (the shipped catalogue stays), and a listing is not a model call.
      if (request.method === 'GET') {
        response.writeHead(404, { 'content-type': 'application/json' });
        response.end('{}');
        return;
      }
      const openAi = request.url?.endsWith('/chat/completions') === true;
      const key = openAi
        ? (request.headers.authorization ?? '').replace(/^Bearer /, '')
        : String(request.headers['x-api-key'] ?? '');
      calls.push(key);
      if (limited.has(key)) {
        response.writeHead(429, { 'content-type': 'application/json', 'retry-after': '600' });
        response.end(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }));
        return;
      }
      const body = JSON.parse(raw) as {
        messages: { role: string; content: string | { type: string; text?: string }[] }[];
      };
      const last = body.messages.filter((message) => message.role === 'user').at(-1)?.content ?? '';
      const said = typeof last === 'string' ? last : (last.find((part) => part.type === 'text')?.text ?? '');
      const text = `Echo: ${said}`;
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      if (openAi) {
        const chunk = (value: Record<string, unknown>): void => {
          response.write(`data: ${JSON.stringify(value)}\n\n`);
        };
        chunk({ choices: [{ index: 0, delta: { content: text } }] });
        chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
        chunk({ choices: [], usage: { prompt_tokens: 40, completion_tokens: 6 } });
        response.end('data: [DONE]\n\n');
        return;
      }
      const send = (event: Record<string, unknown>): void => {
        response.write(`event: ${String(event['type'])}\ndata: ${JSON.stringify(event)}\n\n`);
      };
      send({ type: 'message_start', message: { usage: { input_tokens: 40, output_tokens: 1 } } });
      send({ type: 'content_block_start', index: 0, content_block: { type: 'text' } });
      send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
      send({ type: 'content_block_stop', index: 0 });
      send({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 6 } });
      send({ type: 'message_stop' });
      response.end();
    });
  };
  const server: Server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    calls,
    limited,
    close: () =>
      new Promise((resolve) =>
        server.close(() => {
          resolve();
        }),
      ),
  };
}

/** The environment the desktop app gives the engine (src-tauri engine.rs), plus the environment's key. */
function launcherEnv(dir: string, vendor: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env['PATH'],
    HOME: dir,
    HOST: '127.0.0.1',
    PORT: '0',
    LOCAL_TOKEN: randomBytes(32).toString('hex'),
    DATABASE_URL: `sqlite:${join(dir, 'app.db')}`,
    PROJECTS_ROOT: join(dir, 'projects'),
    NODE_ENV: 'production',
    MIGRATE_ON_START: 'true',
    LOG_LEVEL: 'silent',
    LAN_PORT: '0',
    LOCAL_VAULT_STORE: 'file',
    ANTHROPIC_API_KEY: ENV_KEY,
    ANTHROPIC_BASE_URL: vendor,
    FIREWORKS_API_KEY: FW_KEY,
    FIREWORKS_BASE_URL: vendor,
    // The picker's list: the mutant's gateway can then answer with the configuration's key.
    LLM_MODELS: 'anthropic/claude-sonnet-5-5',
  };
}

interface Answer {
  readonly status: number;
  readonly text: string;
  readonly json: unknown;
}
type Call = (method: string, path: string, body?: unknown) => Promise<Answer>;

interface Engine {
  readonly call: Call;
  stop(): Promise<void>;
}

const running = new Set<ChildProcess>();

function launch(env: NodeJS.ProcessEnv, entry: readonly string[]): Promise<Engine> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [...entry], { env, cwd: SERVER_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error('no engine-ready line within 60 s'));
    }, 60_000);
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
    child.once('exit', (code) => {
      clearTimeout(timer);
      running.delete(child);
      fail(new Error(`the engine exited (${String(code)}) before it was ready: ${err.slice(-2000)}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match === null) return;
      clearTimeout(timer);
      child.removeAllListeners('exit');
      const base = `http://127.0.0.1:${match[1] ?? ''}`;
      const token = env['LOCAL_TOKEN'] ?? '';
      const call: Call = async (method, path, body) => {
        const response = await fetch(`${base}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const text = await response.text();
        let json: unknown;
        try {
          json = text === '' ? null : JSON.parse(text);
        } catch {
          json = null;
        }
        return { status: response.status, text, json };
      };
      done({
        call,
        stop: () =>
          new Promise((stopped) => {
            child.once('exit', () => {
              running.delete(child);
              stopped();
            });
            child.kill('SIGTERM');
          }),
      });
    });
  });
}

/** The SSE events of a streamed reply (`data:` lines), parsed. */
function eventsOf(body: string): { type: string; [key: string]: unknown }[] {
  return body
    .split('\n\n')
    .map((block) =>
      block
        .split('\n')
        .filter((line) => line.startsWith('data: '))
        .map((line) => line.slice(6))
        .join('\n'),
    )
    .filter((data) => data !== '')
    .map((data) => JSON.parse(data) as { type: string; [key: string]: unknown });
}

/** The whole flow on one fresh app folder; its failures (none on the real engine). */
async function chatBillingFlow(entry: readonly string[]): Promise<string[]> {
  const failures: string[] = [];
  const vendor = await standIn();
  const dir = await mkdtemp(join(tmpdir(), 'chat-billing-'));
  const engine = await launch(launcherEnv(dir, vendor.url), entry);
  const ok = async <T>(what: string, method: string, path: string, body?: unknown): Promise<T | null> => {
    const answer = await engine.call(method, path, body);
    if (answer.status !== 200) {
      failures.push(`${what}: ${String(answer.status)} ${answer.text.slice(0, 300)}`);
      return null;
    }
    return answer.json as T;
  };
  const newestRow = async (): Promise<LedgerRow | undefined> =>
    (await ok<LedgerPage>('ledger', 'GET', '/v1/ai-ledger?limit=5'))?.rows[0];
  const reply = async (conversationId: string, content: string) => {
    const answer = await engine.call('POST', `/v1/conversations/${conversationId}/messages`, {
      clientMessageId: randomUUID(),
      assistantClientMessageId: randomUUID(),
      content,
    });
    return eventsOf(answer.text).at(-1);
  };
  const report = async () => (await ok<AccountReport>('report', 'GET', '/v1/ai-ledger/accounts'))?.accounts ?? [];
  try {
    // ── 1: the seeded app default pays for a reply ────────────────────────────────────────────────────────────
    const pools = await ok<{ pools: AiPool[] }>('pools', 'GET', '/v1/ai-pools');
    const seeded = pools?.pools.find((pool) => pool.level === 'person' && pool.ownerId === LOCAL_USER_ID);
    if ([...(seeded?.accountIds ?? [])].sort().join() !== [ENV_ID, FW_ID].sort().join())
      failures.push(`the app default is ${JSON.stringify(seeded)}`);
    const conversation = await ok<Conversation>('conversation', 'POST', '/v1/conversations', {});
    if (conversation === null) return failures;
    const first = await reply(conversation.id, 'first');
    if (first?.type !== 'message.completed') failures.push(`the first reply ended ${JSON.stringify(first)}`);
    const row1 = await newestRow();
    const answered1 = row1?.hops.at(-1);
    if (
      row1?.feature !== 'chat' ||
      row1.outcome !== 'ok' ||
      row1.accountId !== ENV_ID ||
      answered1?.accountId !== ENV_ID ||
      answered1.trigger !== null
    )
      failures.push(`the first reply's ledger row: ${JSON.stringify(row1)}`);
    if (vendor.calls.join() !== ENV_KEY) failures.push(`the vendor saw ${String(vendor.calls.length)} calls (want 1)`);

    // ── 2: the environment's account is in the per-account report ─────────────────────────────────────────────
    const listed = (await report()).find((account) => account.accountId === ENV_ID);
    if (listed?.requests !== 1) failures.push(`the report's environment account: ${JSON.stringify(listed)}`);

    // ── 3: the Anthropic key is rate-limited; the same tier's next model answers on the Fireworks account ─────
    vendor.limited.add(ENV_KEY);
    vendor.calls.length = 0;
    const second = await reply(conversation.id, 'second');
    if (second?.type !== 'message.completed') failures.push(`the second reply ended ${JSON.stringify(second)}`);
    const row2 = await newestRow();
    const hops2 = row2?.hops ?? [];
    const firstHop = hops2[0];
    const lastHop = hops2.at(-1);
    if (
      row2?.outcome !== 'ok' ||
      row2.accountId !== FW_ID ||
      row2.modelId !== 'fireworks/glm-5p3' ||
      row2.tier !== 'standard' ||
      firstHop?.accountId !== ENV_ID ||
      firstHop.trigger !== 'rate-limit' ||
      lastHop?.accountId !== FW_ID ||
      lastHop.trigger !== null ||
      hops2.some((hop) => hop.tier !== 'standard')
    )
      failures.push(`the fallback row: ${JSON.stringify(row2)}`);
    if (vendor.calls.join() !== `${ENV_KEY},${FW_KEY}`)
      failures.push(`the vendor saw ${String(vendor.calls.length)} calls for the fallback (want 2)`);

    // ── 4: the limit is remembered ───────────────────────────────────────────────────────────────────────────
    const accounts = await ok<{ accounts: AiAccount[] }>('accounts', 'GET', '/v1/ai-accounts');
    const envAccount = accounts?.accounts.find((account) => account.id === ENV_ID);
    if (envAccount?.status.kind !== 'limited' || envAccount.status.reason !== 'rate-limit')
      failures.push(`the environment account's status: ${JSON.stringify(envAccount?.status)}`);
    const usage = await ok<AiAccountUsage>('usage', 'GET', `/v1/ai-accounts/${ENV_ID}/usage`);
    if (usage?.lastLimit?.reason !== 'rate-limit' || usage.requests !== 1 || usage.resetsAt === null)
      failures.push(`the environment account's meter: ${JSON.stringify(usage)}`);
    const both = await report();
    const envRow = both.find((account) => account.accountId === ENV_ID);
    const fwRow = both.find((account) => account.accountId === FW_ID);
    if (envRow?.requests !== 1 || fwRow?.requests !== 1) failures.push(`the report: ${JSON.stringify(both)}`);
    vendor.calls.length = 0;
    const third = await reply(conversation.id, 'third');
    if (third?.type !== 'message.completed') failures.push(`the third reply ended ${JSON.stringify(third)}`);
    if (vendor.calls.join() !== FW_KEY)
      failures.push(`the limited key was asked again (${String(vendor.calls.filter((k) => k === ENV_KEY).length)})`);

    // ── 5: nobody can pay: the typed refusal ─────────────────────────────────────────────────────────────────
    await ok('empty pool', 'PUT', '/v1/ai-pools', {
      level: 'person',
      ownerId: LOCAL_USER_ID,
      accountIds: [],
      borrowFrom: null,
    });
    vendor.calls.length = 0;
    const refused = await reply(conversation.id, 'fourth');
    const error = refused?.['error'] as { code?: string; message?: string } | undefined;
    if (
      refused?.type !== 'message.error' ||
      error?.code !== 'unavailable' ||
      error.message !== 'No account can pay for this work.'
    )
      failures.push(`the refusal: ${JSON.stringify(refused)}`);
    if (vendor.calls.length !== 0)
      failures.push(`the refusal still reached the vendor (${String(vendor.calls.length)})`);
    const parked = await newestRow();
    if (parked?.outcome !== 'parked' || parked.feature !== 'chat')
      failures.push(`the refusal's ledger row: ${JSON.stringify(parked)}`);
    return failures;
  } finally {
    await engine.stop();
    await vendor.close();
    await rm(dir, { recursive: true, force: true });
  }
}

afterAll(() => {
  for (const child of running) child.kill('SIGKILL');
});

describe('verify-chat-billing: chat replies paid through the AI accounts in the local app', () => {
  let real: string[] = [];
  beforeAll(async () => {
    real = await chatBillingFlow([MAIN]);
  }, 180_000);

  it('the real engine (server/main.ts): paid by the pool, rolled over, limit remembered, refused when empty', () => {
    expect(real).toEqual([]);
  });

  it("MUTANT: a chat whose agent is paid off the chat's payer is caught", async () => {
    const failures = await chatBillingFlow([CHILD, 'serve', '--bypass']);
    expect(failures).toContainEqual(expect.stringMatching(/^the first reply's ledger row/));
    expect(failures).toContainEqual(expect.stringMatching(/^the refusal/));
  }, 180_000);
});

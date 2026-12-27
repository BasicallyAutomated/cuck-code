/**
 * Local mode (`--server local`, L.10): the app folder's engine (`buildApp(LOCAL_MODULES)`) booted IN the CLI's process,
 * with a stand-in for the vendor's Messages API (a real HTTP server speaking its streaming events) behind the
 * ENVIRONMENT's key, and the real Node tool host on a temporary folder (the session is client-hosted). No hub anywhere:
 *
 *  - a headless turn: the model asks to read a file, the CLI's own host reads it from the folder, the model sees the
 *    content (inside the untrusted envelope) and answers; the key reaches the vendor and nothing on disk
 *  - the records are the engine's: the session, its finished turn and a ledger row per call in the app folder's
 *    database (the CLI's old `<state>/local.db` is never made); `--continue` resumes from it (the model sees the
 *    earlier turn)
 *  - a write in Auto-edit lands in the folder; in Plan nothing is written
 *  - negative control: without the key no account can pay, and nothing reaches the vendor
 *
 * Each folder's app default is set first, the way the person sets it once in Settings: the environment's Anthropic
 * account pays (./local-engine-setup.ts).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { HeadlessResult } from '../src/headless.ts';
import { randomUUID } from 'node:crypto';
import type { ModelPort } from '@cuckcode/agent-runtime';
import { LocalBackend } from '../src/local/backend.ts';
import { localDbOf } from '../src/local/index.ts';
import { LocalStore } from '../src/local/store.ts';
import { main } from '../src/main.ts';
import { envName } from '../src/brand.ts';
import { captureIo, testEnv, type TestEnv } from './helpers.ts';
import { configureLocalEngine } from './local-engine-setup.ts';

interface Seen {
  readonly key: string | undefined;
  readonly body: {
    /** Offered to the agent's turns; the engine's background calls (a new model chain's evaluations) offer none. */
    readonly tools?: readonly unknown[];
    readonly messages: readonly {
      role: string;
      content: readonly { type: string; text?: string; content?: string }[];
    }[];
  };
}

const KEY = 'sk-local-test-0123456789';
let server: Server;
let baseUrl = '';
const seen: Seen[] = [];
/** The calls of the agent's turns, in order (the engine's background evaluations left out). */
const turnCalls = (): Seen[] => seen.filter((call) => (call.body.tools ?? []).length > 0);

/** The scripted vendor: reads the turn's last prompt; one tool call, then a reply that says what the tool gave. */
function answer(request: IncomingMessage, response: ServerResponse): void {
  // The engine asks the vendor for its model list at start (server/core/llm/live-catalogue.ts): this vendor has none.
  if (request.method === 'GET') {
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end('{}');
    return;
  }
  let raw = '';
  request.on('data', (chunk: Buffer) => (raw += chunk.toString('utf8')));
  request.on('end', () => {
    const body = JSON.parse(raw) as Seen['body'];
    seen.push({ key: request.headers['x-api-key'] as string | undefined, body });
    const last = [...body.messages]
      .reverse()
      .find((m) => m.role === 'user' && m.content.some((p) => p.type === 'text'));
    // The person's words are the turn message's last text part (the turn context comes before them).
    const prompt = last?.content.filter((p) => p.type === 'text').at(-1)?.text ?? '';
    const after = last === undefined ? body.messages : body.messages.slice(body.messages.indexOf(last));
    const result = after.flatMap((m) => m.content).find((p) => p.type === 'tool_result');
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (event: Record<string, unknown>): void => {
      response.write(`event: ${String(event['type'])}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    send({ type: 'message_start', message: { usage: { input_tokens: 11, output_tokens: 1 } } });
    if (result === undefined) {
      const write = prompt.startsWith('write');
      const name = write ? 'write_file' : 'read_file';
      const input = write ? { path: 'out.md', content: 'made locally' } : { path: 'hello.txt' };
      send({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name } });
      send({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) },
      });
      send({ type: 'content_block_stop', index: 0 });
      send({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } });
    } else {
      const text = (result.content ?? '').includes('hi from disk') ? 'seen: hi from disk' : 'done';
      send({ type: 'content_block_start', index: 0, content_block: { type: 'text' } });
      send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
      send({ type: 'content_block_stop', index: 0 });
      send({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } });
    }
    send({ type: 'message_stop' });
    response.end();
  });
}

beforeAll(async () => {
  server = createServer(answer);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

let env: TestEnv | null = null;
let configured: string | null = null;
afterEach(async () => {
  await env?.dispose();
  env = null;
  configured = null;
  seen.length = 0;
}, 60_000);

async function run(args: readonly string[], extra: Record<string, string | undefined> = {}) {
  env ??= await testEnv();
  await writeFile(path.join(env.dir, 'hello.txt'), 'hi from disk\n');
  const keyed = { ...env.env, ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: baseUrl };
  if (configured !== env.dir) {
    await configureLocalEngine(keyed, 'anthropic');
    configured = env.dir;
    // Setting the chain started the engine's evaluations of it: what they sent is not the run's.
    seen.length = 0;
  }
  const io = captureIo({ ...keyed, ...extra }, env.dir);
  const code = await main(['--server', 'local', ...args], io);
  return { code, stdout: io.stdoutText(), stderr: io.stderrText(), dir: env.dir };
}

const appOf = (dir: string) => path.join(dir, 'app');

const stateOf = (dir: string) => path.join(dir, 'state');
const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  );

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
}

describe('local mode (--server local)', () => {
  it('runs a turn on the engine in process: the CLI host reads the file, the model sees it and answers', async () => {
    const { code, stdout, stderr, dir } = await run(['-p', 'read hello', '--output-format', 'json']);
    expect(code, stderr).toBe(0);
    const result = JSON.parse(stdout) as HeadlessResult;
    expect(result.subtype).toBe('success');
    expect(result.result).toContain('seen: hi from disk');
    expect(turnCalls()).toHaveLength(2);
    expect(seen.every((call) => call.key === KEY)).toBe(true);
    const toolResult = turnCalls()[1]
      ?.body.messages.flatMap((m) => m.content)
      .find((p) => p.type === 'tool_result');
    expect(String(toolResult?.content)).toContain('hi from disk');
    expect(String(toolResult?.content)).toMatch(/untrusted/i);
    // The records are the engine's (the app folder's database), and the key is in none of them.
    const [appDb] = (await filesUnder(appOf(dir))).filter((file) => file.endsWith(`${path.sep}cuck.db`));
    expect(appDb).toBeDefined();
    const db = new DatabaseSync(appDb ?? '', { readOnly: true });
    try {
      expect((db.prepare('select count(*) as n from agent_sessions').get() as { n: number }).n).toBe(1);
      expect(db.prepare('select status from agent_turns').all()).toEqual([{ status: 'done' }]);
      // The turn's two model calls; main-turn Auto's router call is billed too, and is counted apart.
      const ledger = db
        .prepare("select outcome, input_tokens from ai_ledger where outcome = 'ok' and role <> 'fast'")
        .all();
      expect(ledger).toEqual([
        { outcome: 'ok', input_tokens: 11 },
        { outcome: 'ok', input_tokens: 11 },
      ]);
    } finally {
      db.close();
    }
    expect(await exists(localDbOf(stateOf(dir)))).toBe(false);
    for (const file of await filesUnder(dir)) expect(await readFile(file, 'latin1'), file).not.toContain(KEY);
  });

  it('the key is held in memory only: in no file of the settings, the state or the folder, and in no output (even --verbose)', async () => {
    const { code, stdout, stderr, dir } = await run(['-p', 'read hello', '--verbose']);
    expect(code).toBe(0);
    expect(seen.every((call) => call.key === KEY)).toBe(true);
    expect(stdout).not.toContain(KEY);
    expect(stderr).not.toContain(KEY);
    const files = await filesUnder(dir);
    expect(files.some((file) => file.startsWith(stateOf(dir)))).toBe(true);
    for (const file of files) expect(await readFile(file, 'latin1'), file).not.toContain(KEY);
  });

  it('--continue resumes from the engine: the model sees the earlier turn', async () => {
    expect((await run(['-p', 'read hello'])).code).toBe(0);
    seen.length = 0;
    expect((await run(['-p', 'read it again', '--continue'])).code).toBe(0);
    const texts = turnCalls()[0]?.body.messages.flatMap((m) =>
      m.content.flatMap((p) => (p.text === undefined ? [] : [p.text])),
    );
    expect(texts).toContain('read hello');
    expect(texts).toContain('read it again');
  });

  it('a write in Auto-edit lands in the folder; in Plan nothing is written', async () => {
    const plan = await run(['-p', 'write out', '--permission-mode', 'plan']);
    expect(plan.code).toBe(0);
    expect(await exists(path.join(plan.dir, 'out.md'))).toBe(false);
    // The scripted vendor answers turns, not the review check a turn that wrote files ends with: the old defaults (`tierA`).
    const edit = await run(['-p', 'write out', '--permission-mode', 'acceptEdits'], { CUCK_QUALITY_ARM: 'tierA' });
    expect(edit.code).toBe(0);
    expect(await readFile(path.join(edit.dir, 'out.md'), 'utf8')).toBe('made locally');
  });

  it('negative control: without the key no account can pay, and nothing reaches the vendor', async () => {
    const { code, stderr } = await run(['-p', 'read hello'], {
      ANTHROPIC_API_KEY: undefined,
      [envName('ANTHROPIC_API_KEY')]: undefined,
    });
    expect(code).toBe(1);
    // The router's "No account can pay" becomes what to set (overnight 2026-11-19).
    expect(stderr).toContain('no model key: set ANTHROPIC_API_KEY');
    expect(seen).toHaveLength(0);
  });

  it('Plan never sends a call that changes anything, whatever the client host would do', async () => {
    // Straight at the backend, with no CLI host to refuse it: the backend's own guard is all there is.
    const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
    const model: ModelPort = {
      async *stream(request) {
        await Promise.resolve();
        const done = request.messages.some((m) => m.content.some((p) => p.type === 'tool_result'));
        if (!done) yield { type: 'tool_use', id: 't1', name: 'run_command', input: { command: 'touch made' } };
        else yield { type: 'text.delta', text: 'ok' };
        yield { type: 'done', stopReason: done ? 'end_turn' : 'tool_use', modelId: 's', tier: null, usage, hops: [] };
      },
    };
    const backend = new LocalBackend({ store: new LocalStore(new DatabaseSync(':memory:'), randomUUID), model });
    const signal = new AbortController().signal;
    try {
      const project = await backend.request(
        'createCodeProject',
        { body: { name: 'p', source: { kind: 'empty' } } },
        { signal },
      );
      const requests: string[] = [];
      for (const mode of ['plan', 'bypass'] as const) {
        const session = await backend.request(
          'startCodeSession',
          { path: { projectId: project.id }, body: { toolHost: 'client', permissionMode: mode } },
          { signal },
        );
        await backend.startStream(
          {
            kind: 'code',
            sessionId: session.id,
            streamId: randomUUID(),
            request: { clientMessageId: 'c', assistantClientMessageId: `a-${mode}`, content: 'run it' },
          },
          {
            signal,
            onEvent: (event) => {
              if (event.type !== 'tool.request') return;
              requests.push(`${mode}:${event.call.tool}`);
              void backend.request(
                'submitCodeToolResult',
                { path: { sessionId: session.id }, body: { callId: event.call.id, result: { ok: true, output: {} } } },
                { signal },
              );
            },
          },
        );
      }
      // Bypass is the negative control: the same call IS sent there.
      expect(requests).toEqual(['bypass:cmd.run']);
    } finally {
      backend.dispose();
    }
  });
});

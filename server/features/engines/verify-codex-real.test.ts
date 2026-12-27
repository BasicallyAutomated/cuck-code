/**
 * verify-codex-real: the Codex adapter against the REAL `codex` binary (`CODEX_REAL_BINARY=<path>`; skipped without
 * it: CI has no Codex), with no account: an OpenAI key account's run, its model provider pointed at a stand-in
 * Responses API on 127.0.0.1 (./testing/fake-responses.ts). It proves what the stand-in cannot, that the protocol the
 * adapter speaks is the one the real app-server speaks:
 *
 *  - a turn's words and tokens; a command waits for the card (Ask: Codex's `untrusted`) and runs only when allowed,
 *    is declined when denied (the file it would write is not there: the negative control);
 *  - the thread resumes by id in the account's CODEX_HOME with its history (the provider receives the earlier words);
 *  - an MCP tool this app lends is asked about, then called;
 *  - a usage limit (OpenAI's 429 `usage_limit_reached`) ends the run with `limit`;
 *  - the rollout Codex writes is the format ../sessions/codex-rollout-parse.ts reads.
 *
 * Measured with codex-cli 0.171.0 (the serve image's pin).
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EngineEvent, EngineHandle, Mode } from '@cuckcode/agent-runtime';
import { Secret } from '../../core/secrets/index.ts';
import { readRollout } from '../sessions/codex-rollout-parse.ts';
import { CodexEngine } from './codex.ts';
import { fakeResponses, type FakeResponses } from './testing/fake-responses.ts';
import { ToolsBridge } from './tools-bridge.ts';
import type { EngineSignInPort } from './sign-in.ts';

const REAL = process.env['CODEX_REAL_BINARY'];

describe.skipIf(REAL === undefined || REAL === '')('verify-codex-real (the real codex binary)', () => {
  let fake: FakeResponses;
  let scratch: string;
  let codexHome: string;
  let home: string;

  beforeAll(async () => {
    fake = await fakeResponses();
    scratch = await mkdtemp(join(tmpdir(), 'codex-real-'));
    codexHome = join(scratch, 'codex-home');
    home = join(scratch, 'home');
    // As ensureAccountFolders leaves an account's folders.
    await mkdir(codexHome, { mode: 0o700 });
    await mkdir(home, { mode: 0o700 });
  });
  afterAll(async () => {
    await fake.close();
    await rm(scratch, { recursive: true, force: true });
  });

  const signIns = (): EngineSignInPort => ({
    signIn: () =>
      Promise.resolve({
        kind: 'api-key',
        accountId: 'acct',
        vendor: 'openai-compatible',
        secret: new Secret('sk-stand-in-key-0000'),
        codexFolders: { codexHome, home },
        baseUrl: fake.baseUrl,
      }),
  });

  async function start(
    root: string,
    options: { readonly mode?: Mode; readonly resumeId?: string | null; readonly tools?: ToolsBridge } = {},
  ): Promise<{
    engine: CodexEngine;
    handle: EngineHandle;
    next: (until: (e: EngineEvent) => boolean) => Promise<EngineEvent[]>;
  }> {
    const engine = new CodexEngine({
      binary: REAL ?? 'codex',
      signIns: signIns(),
      ...(options.tools === undefined ? {} : { toolServer: options.tools }),
    });
    const handle = await engine.start(
      {
        engine: 'codex',
        sessionId: 's',
        root,
        mode: options.mode ?? 'ask',
        accountId: 'acct',
        modelId: 'gpt-fake',
        ledger: { kind: 'session', projectId: 'p', sessionId: 's' },
        resumeId: options.resumeId ?? null,
      },
      new AbortController().signal,
    );
    const iterator = handle.events[Symbol.asyncIterator]();
    const next = async (until: (e: EngineEvent) => boolean): Promise<EngineEvent[]> => {
      const seen: EngineEvent[] = [];
      for (;;) {
        const step = await Promise.race([
          iterator.next(),
          new Promise<IteratorResult<EngineEvent>>((resolve) =>
            setTimeout(() => {
              resolve({ value: undefined, done: true });
            }, 30_000).unref(),
          ),
        ]);
        if (step.done === true) return seen;
        seen.push(step.value);
        if (until(step.value)) return seen;
      }
    };
    return { engine, handle, next };
  }

  const textOf = (events: readonly EngineEvent[]): string =>
    events.flatMap((e) => (e.type === 'text.delta' ? [e.text] : [])).join('');
  let thread: string | null = null;

  it('a turn: its thread, its words and its tokens', async () => {
    const root = await mkdtemp(join(scratch, 'work-'));
    const run = await start(root);
    const begun = await run.next((e) => e.type === 'started');
    thread =
      begun.find((e) => e.type === 'started')?.type === 'started'
        ? (begun[0] as { engineSessionId: string }).engineSessionId
        : null;
    expect(thread).toMatch(/^[0-9a-f-]{36}$/);
    await run.engine.send(run.handle, 'hello there');
    const events = await run.next((e) => e.type === 'cost' || e.type === 'ended');
    expect(textOf(events)).toBe('echo: hello there');
    expect(events.at(-1)).toMatchObject({
      type: 'cost',
      costUsd: null,
      inputTokens: 60,
      cacheReadTokens: 40,
      outputTokens: 7,
    });
    expect(events.some((e) => e.type === 'replayed' && e.text === 'hello there')).toBe(true);
    // A command in Ask: Codex asks, and runs it once allowed.
    await run.engine.send(run.handle, 'RUN it');
    const asked = await run.next((e) => e.type === 'permission');
    const card = asked.at(-1);
    expect(card).toMatchObject({ type: 'permission', tool: 'shell' });
    expect((card as { target: string }).target).toContain('echo hi > made.txt');
    await run.engine.answer(run.handle, (card as { requestId: string }).requestId, 'allow_once');
    const after = await run.next((e) => e.type === 'cost' || e.type === 'ended');
    expect(textOf(after)).toBe('echo: tool done');
    expect(existsSync(join(root, 'made.txt'))).toBe(true);
    await run.engine.stop(run.handle, { force: false });
  });

  it('a denied command is declined, and its file is never written (negative control)', async () => {
    const root = await mkdtemp(join(scratch, 'work-'));
    const run = await start(root);
    await run.next((e) => e.type === 'started');
    await run.engine.send(run.handle, 'RUN it');
    const asked = await run.next((e) => e.type === 'permission');
    await run.engine.answer(run.handle, (asked.at(-1) as { requestId: string }).requestId, 'deny');
    const after = await run.next((e) => e.type === 'cost' || e.type === 'ended');
    expect(after.some((e) => e.type === 'tool' && e.ok === false)).toBe(true);
    expect(existsSync(join(root, 'made.txt'))).toBe(false);
    await run.engine.stop(run.handle, { force: false });
  });

  it('resumes the thread with its history', async () => {
    const root = await mkdtemp(join(scratch, 'work-'));
    const run = await start(root, { resumeId: thread });
    await run.next((e) => e.type === 'started');
    const before = fake.requests.length;
    await run.engine.send(run.handle, 'and again');
    await run.next((e) => e.type === 'cost' || e.type === 'ended');
    const sent = JSON.stringify(fake.requests.slice(before));
    expect(sent).toContain('hello there');
    expect(sent).toContain('and again');
    await run.engine.stop(run.handle, { force: false });
  });

  it('reads the rollout Codex wrote', async () => {
    const files = await findFiles(join(codexHome, 'sessions'));
    const file = files.find((path) => path.endsWith(`${thread ?? ''}.jsonl`));
    expect(file).toBeDefined();
    const bytes = await readFile(file ?? '');
    const read = readRollout(bytes, 0, 'quiet', Date.now());
    expect(read.threadId).toBe(thread);
    expect(read.turns.map((turn) => turn.input)).toEqual(['hello there', 'RUN it', 'and again']);
    expect(read.turns[0]?.steps.some((step) => step.kind === 'model' && step.text === 'echo: hello there')).toBe(true);
    expect(read.turns[1]?.steps.some((step) => step.kind === 'tool')).toBe(true);
  });

  it('asks about a lent MCP tool that changes things, then calls it', async () => {
    const calls: unknown[] = [];
    const bridge = await ToolsBridge.open(
      [
        {
          name: 'note_tool',
          description: 'Keeps a note',
          inputSchema: { type: 'object', properties: { note: { type: 'string' } } },
          readOnly: false,
          call: (input) => {
            calls.push(input);
            return Promise.resolve({ ok: true, value: { kept: true } });
          },
        },
      ],
      () => false,
    );
    try {
      const root = await mkdtemp(join(scratch, 'work-'));
      const run = await start(root, { tools: bridge });
      await run.next((e) => e.type === 'started');
      await run.engine.send(run.handle, 'MCP note_tool');
      const asked = await run.next((e) => e.type === 'permission');
      expect(asked.at(-1)).toMatchObject({ type: 'permission', tool: 'mcp__app__note_tool' });
      await run.engine.answer(run.handle, (asked.at(-1) as { requestId: string }).requestId, 'allow_once');
      await run.next((e) => e.type === 'cost' || e.type === 'ended');
      expect(calls).toEqual([{ note: 'hi' }]);
      await run.engine.stop(run.handle, { force: false });
    } finally {
      await bridge.close();
    }
  });

  it('a usage limit ends the run with `limit`', async () => {
    const root = await mkdtemp(join(scratch, 'work-'));
    const run = await start(root);
    await run.next((e) => e.type === 'started');
    await run.engine.send(run.handle, 'LIMIT now');
    const events = await run.next((e) => e.type === 'ended');
    expect(events.at(-1)).toMatchObject({ type: 'ended', reason: 'failed' });
    expect((events.at(-1) as { limit?: unknown }).limit).toBeDefined();
  });
});

async function findFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await findFiles(path)));
    else out.push(path);
  }
  return out;
}

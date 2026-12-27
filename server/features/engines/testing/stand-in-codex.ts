/**
 * A scripted stand-in for the unmodified `codex` binary (no vendor, no account), speaking what the adapter uses of it:
 *
 *   codex --version                 `codex-cli 0.171.0`
 *   codex login --device-auth       Codex's device-code screen, then signs the CODEX_HOME in (a stand-in auth.json)
 *   codex login status / logout     whether CODEX_HOME holds a sign-in; remove it
 *   codex app-server [-c k=v …]     the app-server's JSON-RPC over stdio (no `jsonrpc` member, one object a line)
 *
 * The app-server's messages are the shapes the real 0.171.0 sent on 2026-11-29 (measured against a local stand-in
 * model provider), trimmed to the fields the adapter reads. A message's words choose the script:
 *
 *   (anything)    `echo: <words>` as two deltas, a token update, a completed turn
 *   PERMISSION    asks to run `rm -rf build` (`item/commandExecution/requestApproval`) and waits for the answer
 *   EDIT          asks to change `src/app.ts` (`item/fileChange/requestApproval`)
 *   MCP <tool>    calls the lent tools server's `<tool>` over HTTP (MCP), asking first when its approval mode is `prompt`
 *   QUESTION      asks the person a question (`item/tool/requestUserInput`)
 *   LIMIT         the account's usage window is full: the turn fails with `usageLimitExceeded`
 *   ERROR         the turn fails with another error; LEAK prints its key into that error
 *   SLOW          answers after 1.5 s, so a message can be steered in (`turn/steer`, echoed as a `userMessage`);
 *                 its answer ends `| heard: <the steered words>`
 *
 * It writes a rollout per thread under `$CODEX_HOME/sessions/YYYY/MM/DD/` in the real format (`session_meta`, then
 * `response_item` messages and calls, `event_msg` `task_complete`), refuses `thread/resume` of a thread it has no
 * rollout for, and fails a turn when it is signed in with nothing (no auth.json and no key for its provider). It writes
 * `seen-codex.json` in its working folder: variable NAMES, its CODEX_HOME and HOME, whether it had a key, its `-c`
 * keys and the thread's policy (never a value of a key).
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

type Json = Record<string, unknown>;
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const args = process.argv.slice(2);
const home = process.env['CODEX_HOME'] ?? join(process.env['HOME'] ?? '.', '.codex');
const authFile = join(home, 'auth.json');

if (args.includes('--version')) {
  process.stdout.write('codex-cli 0.171.0\n');
  process.exit(0);
}

/** `-c key=value` pairs, values as TOML would read them (a quoted string, a bool, a number, else the raw text). */
const config = new Map<string, unknown>();
for (let i = 0; i < args.length; i += 1) {
  if (args[i] !== '-c') continue;
  const pair = args[i + 1] ?? '';
  const at = pair.indexOf('=');
  const raw = pair.slice(at + 1);
  let value: unknown = raw;
  try {
    value = JSON.parse(raw);
  } catch {
    // a bare TOML word
  }
  config.set(pair.slice(0, at), value);
}

const command = args.find((arg) => !arg.startsWith('-') && !args[args.indexOf(arg) - 1]?.startsWith('-c'));

if (command === 'login') {
  if (args.includes('status')) {
    const signedIn = existsSync(authFile);
    process.stdout.write(signedIn ? 'Logged in using ChatGPT\n' : 'Not logged in\n');
    process.exit(signedIn ? 0 : 1);
  }
  // Codex's device-code screen, in the real 0.171.0's words (its strings), then a sign-in once "the person" approves.
  process.stdout.write(
    'Follow these steps to sign in with ChatGPT using device code authorization:\n\n' +
      '1. Open this link in your browser and sign in to your account\n   https://auth.openai.com/codex/device\n\n' +
      '2. Enter this one-time code (expires in 15 minutes)\n   STND-1234\n\n' +
      'Continue only if you started this login in Codex. If a website or another person gave you this code, cancel.\n\n',
  );
  setTimeout(
    () => {
      mkdirSync(home, { recursive: true });
      writeFileSync(authFile, JSON.stringify({ auth_mode: 'chatgpt', stand_in: true }), { mode: 0o600 });
      process.stdout.write('Successfully logged in\n');
      process.exit(0);
    },
    Number(process.env['STAND_IN_CODEX_LOGIN_MS'] ?? 300),
  ).unref();
  setInterval(() => undefined, 1_000);
} else if (command === 'logout') {
  rmSync(authFile, { force: true });
  process.stdout.write('Successfully logged out\n');
  process.exit(0);
} else if (command === 'app-server') {
  appServer();
} else {
  process.stderr.write(`stand-in codex: unknown command ${command ?? '(none)'}\n`);
  process.exit(2);
}

function appServer(): void {
  const provider = str(config.get('model_provider')) || 'openai';
  const keyVar = config.get(`model_providers.${provider}.env_key`);
  const key = typeof keyVar === 'string' ? (process.env[keyVar] ?? null) : null;
  const signedIn = existsSync(authFile) || key !== null;
  writeFileSync(
    'seen-codex.json',
    JSON.stringify({
      variables: Object.keys(process.env).sort(),
      codexHome: process.env['CODEX_HOME'] ?? null,
      home: process.env['HOME'] ?? null,
      hadKey: key !== null,
      provider,
      configKeys: [...config.keys()].sort(),
      config: Object.fromEntries([...config].filter(([name]) => !/key|token|secret/i.test(name))),
    }),
  );
  const send = (message: Json): void => {
    process.stdout.write(`${JSON.stringify(message)}\n`);
  };
  const notify = (method: string, params: Json): void => {
    send({ method, params, emittedAtMs: Date.now() });
  };
  let nextRequest = 0;
  const waiting = new Map<number, (result: Json) => void>();
  const ask = (method: string, params: Json): Promise<Json> => {
    const id = nextRequest;
    nextRequest += 1;
    send({ method, id, params });
    return new Promise((resolve) => waiting.set(id, resolve));
  };

  interface Thread {
    readonly id: string;
    readonly rollout: string;
    readonly policy: unknown;
    total: number;
    turn: { id: string; steered: string[]; wake: (() => void) | null } | null;
  }
  const threads = new Map<string, Thread>();
  const write = (thread: Thread, type: string, payload: Json): void => {
    appendFileSync(thread.rollout, `${JSON.stringify({ timestamp: new Date().toISOString(), type, payload })}\n`);
  };
  const rolloutOf = (id: string): string | null => {
    const root = join(home, 'sessions');
    const walk = (dir: string): string | null => {
      for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          const found = walk(path);
          if (found !== null) return found;
        } else if (entry.name.endsWith(`${id}.jsonl`)) return path;
      }
      return null;
    };
    return walk(root);
  };
  const threadView = (thread: Thread): Json => ({
    id: thread.id,
    sessionId: thread.id,
    path: thread.rollout,
    cwd: process.cwd(),
    model: 'gpt-stand-in',
    modelProvider: provider,
    cliVersion: '0.171.0',
    status: { type: 'idle' },
    turns: [],
  });
  const open = (params: Json, resumeId: string | null): Thread => {
    const id = resumeId ?? randomUUID();
    const day = new Date().toISOString().slice(0, 10).split('-');
    const dir = join(home, 'sessions', ...day);
    mkdirSync(dir, { recursive: true });
    const rollout = rolloutOf(id) ?? join(dir, `rollout-${new Date().toISOString().replace(/[:.]/g, '-')}-${id}.jsonl`);
    const thread: Thread = { id, rollout, policy: params['approvalPolicy'] ?? null, total: 0, turn: null };
    threads.set(id, thread);
    if (resumeId === null)
      write(thread, 'session_meta', {
        id,
        session_id: id,
        timestamp: new Date().toISOString(),
        cwd: process.cwd(),
        originator: 'stand-in',
        cli_version: '0.171.0',
        model_provider: provider,
        source: 'vscode',
      });
    const seen = JSON.parse(readFileOr('seen-codex.json', '{}')) as Json;
    writeFileSync(
      'seen-codex.json',
      JSON.stringify({
        ...seen,
        thread: {
          approvalPolicy: params['approvalPolicy'] ?? null,
          sandbox: params['sandbox'] ?? null,
          approvalsReviewer: params['approvalsReviewer'] ?? null,
          developerInstructions: params['developerInstructions'] ?? null,
        },
      }),
    );
    return thread;
  };

  const usage = (thread: Thread, turnId: string, input: number, cached: number, output: number): void => {
    thread.total += input + output;
    const last = {
      totalTokens: input + output,
      inputTokens: input,
      cachedInputTokens: cached,
      cacheWriteInputTokens: 0,
      outputTokens: output,
      reasoningOutputTokens: 0,
    };
    notify('thread/tokenUsage/updated', {
      threadId: thread.id,
      turnId,
      tokenUsage: { total: { ...last, totalTokens: thread.total }, last, modelContextWindow: 258_400 },
    });
  };
  const say = (thread: Thread, turnId: string, text: string): void => {
    const id = `msg_${randomUUID().slice(0, 8)}`;
    notify('item/started', { item: { type: 'agentMessage', id, text: '' }, threadId: thread.id, turnId });
    for (const delta of [text.slice(0, 4), text.slice(4)])
      if (delta !== '') notify('item/agentMessage/delta', { threadId: thread.id, turnId, itemId: id, delta });
    notify('item/completed', { item: { type: 'agentMessage', id, text }, threadId: thread.id, turnId });
    write(thread, 'response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
  };
  const userItem = (thread: Thread, turnId: string, text: string): void => {
    const item = {
      type: 'userMessage',
      id: randomUUID(),
      clientId: null,
      content: [{ type: 'text', text, text_elements: [] }],
    };
    notify('item/started', { item, threadId: thread.id, turnId });
    notify('item/completed', { item, threadId: thread.id, turnId });
    write(thread, 'response_item', {
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text }],
      internal_chat_message_metadata_passthrough: { turn_id: turnId, content_item_kinds: ['user.text'] },
    });
  };
  const complete = (thread: Thread, turnId: string, status: string, error: Json | null, started: number): void => {
    thread.turn = null;
    write(thread, 'event_msg', { type: 'task_complete', turn_id: turnId, ...(error === null ? {} : { error }) });
    notify('turn/completed', {
      threadId: thread.id,
      turn: {
        id: turnId,
        items: [],
        status,
        error,
        startedAt: Math.floor(started / 1000),
        durationMs: Date.now() - started,
      },
    });
  };

  async function runTurn(thread: Thread, turnId: string, text: string): Promise<void> {
    const started = Date.now();
    /** What was steered into the turn (its answer says it heard it). */
    const heard: string[] = [];
    write(thread, 'event_msg', { type: 'task_started', turn_id: turnId });
    notify('turn/started', { threadId: thread.id, turn: { id: turnId, items: [], status: 'inProgress', error: null } });
    userItem(thread, turnId, text);
    if (!signedIn) {
      const error = {
        message: 'Not signed in. Run codex login.',
        codexErrorInfo: 'unauthorized',
        additionalDetails: null,
      };
      notify('error', { error, willRetry: false, threadId: thread.id, turnId });
      complete(thread, turnId, 'failed', error, started);
      return;
    }
    if (text.includes('SLOW')) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1_500);
        if (thread.turn !== null)
          thread.turn.wake = () => {
            clearTimeout(timer);
            resolve();
          };
      });
      heard.push(...(thread.turn?.steered ?? []));
      for (const steered of heard) userItem(thread, turnId, steered);
    }
    if (text.includes('LIMIT')) {
      const resetsAt = Math.floor(Date.now() / 1000) + 3_600;
      notify('account/rateLimits/updated', {
        rateLimits: {
          limitId: 'codex',
          primary: { usedPercent: 100, windowDurationMins: 300, resetsAt },
          secondary: { usedPercent: 40, windowDurationMins: 10_080, resetsAt: resetsAt + 86_400 },
          planType: 'plus',
          rateLimitReachedType: 'rate_limit_reached',
        },
      });
      usage(thread, turnId, 50, 0, 0);
      const error = {
        message: 'You’ve hit your usage limit. Try again later.',
        codexErrorInfo: 'usageLimitExceeded',
        additionalDetails: null,
      };
      notify('error', { error, willRetry: false, threadId: thread.id, turnId });
      complete(thread, turnId, 'failed', error, started);
      return;
    }
    if (text.includes('ERROR') || text.includes('LEAK')) {
      const message = text.includes('LEAK') ? `the provider refused key ${key ?? 'none'}` : 'stream disconnected';
      const error = { message, codexErrorInfo: 'other', additionalDetails: null };
      complete(thread, turnId, 'failed', error, started);
      return;
    }
    if (text.includes('PERMISSION')) {
      const itemId = `call_${randomUUID().slice(0, 8)}`;
      const commandText = "/bin/bash -lc 'rm -rf build'";
      const item = {
        type: 'commandExecution',
        id: itemId,
        command: commandText,
        cwd: process.cwd(),
        status: 'inProgress',
        aggregatedOutput: null,
        exitCode: null,
      };
      notify('item/started', { item, threadId: thread.id, turnId });
      const answer = await ask('item/commandExecution/requestApproval', {
        kind: 'command',
        threadId: thread.id,
        turnId,
        itemId,
        command: commandText,
        cwd: process.cwd(),
        availableDecisions: ['accept', 'acceptForSession', 'decline', 'cancel'],
      });
      const ok = answer['decision'] === 'accept' || answer['decision'] === 'acceptForSession';
      notify('item/completed', {
        item: { ...item, status: ok ? 'completed' : 'declined', exitCode: ok ? 0 : null },
        threadId: thread.id,
        turnId,
      });
      write(thread, 'response_item', {
        type: 'function_call',
        name: 'exec_command',
        call_id: itemId,
        arguments: JSON.stringify({ cmd: 'rm -rf build' }),
      });
      write(thread, 'response_item', {
        type: 'function_call_output',
        call_id: itemId,
        output: ok ? 'Process exited with code 0' : 'rejected by user',
      });
      usage(thread, turnId, 120, 20, 9);
      say(thread, turnId, ok ? 'ran it' : 'declined, so I did not run it');
      complete(thread, turnId, 'completed', null, started);
      return;
    }
    if (text.includes('EDIT')) {
      const itemId = `call_${randomUUID().slice(0, 8)}`;
      const item = {
        type: 'fileChange',
        id: itemId,
        changes: [{ path: 'src/app.ts', kind: { type: 'update', move_path: null }, diff: '' }],
        status: 'inProgress',
      };
      notify('item/started', { item, threadId: thread.id, turnId });
      const answer = await ask('item/fileChange/requestApproval', {
        threadId: thread.id,
        turnId,
        itemId,
        reason: null,
        grantRoot: null,
      });
      const ok = answer['decision'] === 'accept' || answer['decision'] === 'acceptForSession';
      notify('item/completed', {
        item: { ...item, status: ok ? 'completed' : 'declined' },
        threadId: thread.id,
        turnId,
      });
      usage(thread, turnId, 80, 0, 5);
      say(thread, turnId, ok ? 'edited' : 'left it');
      complete(thread, turnId, 'completed', null, started);
      return;
    }
    if (text.includes('QUESTION')) {
      const itemId = `call_${randomUUID().slice(0, 8)}`;
      const answer = await ask('item/tool/requestUserInput', {
        threadId: thread.id,
        turnId,
        itemId,
        isBlocking: true,
        autoResolutionMs: null,
        questions: [
          {
            id: 'q1',
            header: 'Colour',
            question: 'Which colour?',
            isOther: true,
            isSecret: false,
            options: [
              { label: 'Red', description: 'warm' },
              { label: 'Blue', description: '' },
            ],
          },
        ],
      });
      usage(thread, turnId, 30, 0, 4);
      say(thread, turnId, `told: ${JSON.stringify(answer['answers'] ?? null).slice(0, 80)}`);
      complete(thread, turnId, 'completed', null, started);
      return;
    }
    const mcp = /MCP (\w+)/.exec(text);
    if (mcp?.[1] !== undefined) {
      const tool = mcp[1];
      const server = [...config.keys()]
        .find((name) => name.startsWith('mcp_servers.') && name.endsWith('.url'))
        ?.split('.')[1];
      const itemId = `call_${randomUUID().slice(0, 8)}`;
      const item = {
        type: 'mcpToolCall',
        id: itemId,
        server: server ?? 'none',
        tool,
        status: 'inProgress',
        arguments: { note: 'hi' },
        result: null,
        error: null,
      };
      notify('item/started', { item, threadId: thread.id, turnId });
      const mode =
        config.get(`mcp_servers.${server ?? ''}.tools.${tool}.approval_mode`) ??
        config.get(`mcp_servers.${server ?? ''}.default_tools_approval_mode`) ??
        'auto';
      let allowed = true;
      if (mode === 'prompt') {
        const answer = await ask('mcpServer/elicitation/request', {
          threadId: thread.id,
          turnId,
          serverName: server,
          mode: 'form',
          message: `Allow the ${server ?? ''} MCP server to run tool "${tool}"?`,
          requestedSchema: { type: 'object', properties: {} },
          _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: tool, tool_params: { note: 'hi' } },
        });
        allowed = answer['action'] === 'accept';
      }
      let result: Json | null = null;
      let error: Json | null = allowed ? null : { message: 'declined by the person' };
      if (allowed && server !== undefined) {
        try {
          result = await callTool(
            String(config.get(`mcp_servers.${server}.url`)),
            process.env[String(config.get(`mcp_servers.${server}.bearer_token_env_var`))] ?? '',
            tool,
          );
        } catch (failure) {
          error = { message: failure instanceof Error ? failure.message : 'the call failed' };
        }
      }
      notify('item/completed', {
        item: { ...item, status: error === null ? 'completed' : 'failed', result, error },
        threadId: thread.id,
        turnId,
      });
      usage(thread, turnId, 60, 0, 6);
      say(
        thread,
        turnId,
        error === null
          ? `tool said: ${JSON.stringify(result).slice(0, 120)}`
          : `tool failed: ${String(error['message'])}`,
      );
      complete(thread, turnId, 'completed', null, started);
      return;
    }
    usage(thread, turnId, 100, 40, 7);
    say(thread, turnId, `echo: ${text}${heard.length === 0 ? '' : ` | heard: ${heard.join(' / ')}`}`);
    complete(thread, turnId, 'completed', null, started);
  }

  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    let message: Json;
    try {
      message = JSON.parse(line) as Json;
    } catch {
      return;
    }
    const id = message['id'];
    const method = message['method'];
    if (typeof method !== 'string') {
      if (typeof id === 'number') waiting.get(id)?.((message['result'] as Json | undefined) ?? {});
      if (typeof id === 'number') waiting.delete(id);
      return;
    }
    const params = (message['params'] as Json | undefined) ?? {};
    const reply = (result: Json): void => {
      send({ id, result });
    };
    const refuse = (text: string): void => {
      send({ error: { code: -32600, message: text }, id });
    };
    switch (method) {
      case 'initialize':
        reply({ userAgent: 'stand-in/0.171.0', codexHome: home, platformFamily: 'unix', platformOs: 'linux' });
        return;
      case 'initialized':
        return;
      case 'thread/start': {
        const thread = open(params, null);
        reply({
          thread: threadView(thread),
          model: 'gpt-stand-in',
          modelProvider: provider,
          approvalPolicy: params['approvalPolicy'] ?? null,
        });
        notify('thread/started', { thread: threadView(thread) });
        return;
      }
      case 'thread/resume': {
        const threadId = str(params['threadId']);
        if (rolloutOf(threadId) === null) {
          refuse(`no rollout found for thread id ${threadId}`);
          return;
        }
        const thread = open(params, threadId);
        reply({ thread: threadView(thread), model: 'gpt-stand-in', modelProvider: provider });
        return;
      }
      case 'turn/start': {
        const thread = threads.get(str(params['threadId']));
        if (thread === undefined) {
          refuse('thread not found');
          return;
        }
        const turnId = randomUUID();
        const text = ((params['input'] as Json[] | undefined) ?? []).map((part) => str(part['text'])).join('\n');
        thread.turn = { id: turnId, steered: [], wake: null };
        reply({ turn: { id: turnId, items: [], status: 'inProgress', error: null } });
        void runTurn(thread, turnId, text);
        return;
      }
      case 'turn/steer': {
        const thread = threads.get(str(params['threadId']));
        if (thread?.turn === null || thread?.turn === undefined || thread.turn.id !== params['expectedTurnId']) {
          refuse('no active turn to steer');
          return;
        }
        const text = ((params['input'] as Json[] | undefined) ?? []).map((part) => str(part['text'])).join('\n');
        thread.turn.steered.push(text);
        reply({ turnId: thread.turn.id });
        return;
      }
      case 'turn/interrupt': {
        const thread = threads.get(str(params['threadId']));
        reply({});
        if (thread?.turn !== null && thread?.turn !== undefined)
          complete(thread, thread.turn.id, 'interrupted', null, Date.now());
        return;
      }
      default:
        refuse(`method not found: ${method}`);
    }
  });
  lines.on('close', () => process.exit(0));
}

function readFileOr(path: string, fallback: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return fallback;
  }
}

/** One MCP `tools/call` on the lent tools server (streamable HTTP, JSON answers), as Codex's client makes it. */
async function callTool(url: string, token: string, tool: string): Promise<Json> {
  const post = async (body: Json): Promise<Json> => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...body }),
    });
    if (!res.ok) throw new Error(`the tools server answered ${String(res.status)}`);
    const text = await res.text();
    return text === '' ? {} : (JSON.parse(text) as Json);
  };
  await post({
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'codex-stand-in', version: '0' } },
  });
  const answer = await post({ id: 2, method: 'tools/call', params: { name: tool, arguments: { note: 'hi' } } });
  return (answer['result'] as Json | undefined) ?? { error: answer['error'] ?? null };
}

/**
 * A scripted stand-in for `opencode serve` (no vendor, 127.0.0.1 only): the HTTP API and server-sent events the
 * adapter drives (`POST /session`, `POST /session/:id/message`, `GET /event`, `POST /session/:id/permissions/:id`,
 * `POST /session/:id/abort`), behind HTTP basic auth with `OPENCODE_SERVER_PASSWORD`.
 *
 * Each message is answered with text (`echo: …`), then a completed assistant message carrying `cost` and `tokens`.
 * `MCP <tool>` calls the lent tools server's `<tool>` (the run's `mcp.app` setting) over HTTP, as OpenCode's MCP client
 * does, asking first unless the `permission` setting allows `app_<tool>`. `PERMISSION` first asks a `bash` permission and waits for its answer; `LEAK` prints its key and exits. It writes
 * `seen-opencode.json` (variable NAMES, its folders, whether it had a key, its provider settings; never a value) and,
 * per message, `asked-opencode.json` (the model it was asked for) in its working folder.
 *
 * With `STAND_IN_OPENCODE_RECORDING` (a recording file, set by the binary's wrapper: the adapter passes no such
 * variable), a message that matches a recorded answer for the asked model writes that answer's files in its working
 * folder (asking a `bash` permission first when the answer does), reporting the answer's tokens: the head-to-head
 * benchmark's recorded provider (../../evaluations/benchmark/testing/recording.ts).
 */
import { createServer, type ServerResponse } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { recordedAnswer, type BenchRecording } from '../../evaluations/benchmark/testing/recording.ts';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  process.stdout.write('0.9.9\n');
  process.exit(0);
}
const password = process.env['OPENCODE_SERVER_PASSWORD'] ?? '';
const key =
  process.env['ANTHROPIC_API_KEY'] ?? process.env['OPENAI_API_KEY'] ?? process.env['FIREWORKS_API_KEY'] ?? null;
writeFileSync(
  'seen-opencode.json',
  JSON.stringify({
    variables: Object.keys(process.env).sort(),
    home: process.env['HOME'] ?? null,
    dataHome: process.env['XDG_DATA_HOME'] ?? null,
    hadKey: key !== null,
    permission:
      (JSON.parse(process.env['OPENCODE_CONFIG_CONTENT'] ?? '{}') as { permission?: unknown }).permission ?? null,
    // The provider settings the run was given (a base URL and `{env:…}` names only: never a key).
    provider: (JSON.parse(process.env['OPENCODE_CONFIG_CONTENT'] ?? '{}') as { provider?: unknown }).provider ?? null,
  }),
);

/** OpenCode asks only where its `permission` setting says `ask`; `allow` runs the tool unasked. */
const bashRule =
  (JSON.parse(process.env['OPENCODE_CONFIG_CONTENT'] ?? '{}') as { permission?: { bash?: string } }).permission?.bash ??
  'ask';
interface Config {
  permission?: Record<string, string>;
  mcp?: Record<string, { url: string; headers?: Record<string, string> }>;
}
const config = JSON.parse(process.env['OPENCODE_CONFIG_CONTENT'] ?? '{}') as Config;
let systemSaid = '';
const feeds = new Set<ServerResponse>();
const send = (type: string, properties: object): void => {
  for (const res of feeds) res.write(`data: ${JSON.stringify({ type, properties })}\n\n`);
};
const waiting = new Map<string, (response: string) => void>();
const SESSION = 'ses_stand_in';
let messages = 0;

async function body(req: import('node:http').IncomingMessage): Promise<Record<string, unknown>> {
  let text = '';
  for await (const chunk of req as AsyncIterable<Buffer>) text += chunk.toString('utf8');
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
}

const recordingFile = process.env['STAND_IN_OPENCODE_RECORDING'];
const recording: BenchRecording | null =
  recordingFile === undefined ? null : (JSON.parse(readFileSync(recordingFile, 'utf8')) as BenchRecording);

/** A recorded answer: ask (when it does), write its files, report its tokens. False: nothing recorded for it. */
async function recorded(text: string, model: string, messageID: string): Promise<boolean> {
  const found = recording === null ? null : recordedAnswer(recording, 'opencode', model, text);
  if (found === null) return false;
  if (found.ask === true && bashRule === 'ask') {
    const id = `per_${String(messages)}`;
    const response = new Promise<string>((resolve) => waiting.set(id, resolve));
    send('permission.updated', { id, sessionID: SESSION, messageID, type: 'bash', pattern: 'node --test' });
    await response;
  }
  for (const [file, content] of Object.entries(found.files)) {
    const target = join(process.cwd(), file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    const part = { id: `prt_e${String(messages)}_${file}`, sessionID: SESSION, messageID, type: 'tool', tool: 'edit' };
    send('message.part.updated', { part: { ...part, state: { status: 'completed', input: { filePath: file } } } });
  }
  send('message.updated', {
    info: {
      id: messageID,
      sessionID: SESSION,
      role: 'assistant',
      cost: found.reportedUsd ?? 0,
      tokens: { input: found.usage.input, output: found.usage.output, reasoning: 0, cache: { read: 0, write: 0 } },
      providerID: model.split('/')[0] ?? 'stand-in',
      modelID: model.split('/').slice(1).join('/'),
      time: { created: Date.now(), completed: Date.now() },
    },
  });
  send('session.idle', { sessionID: SESSION });
  return true;
}

/** One MCP `tools/call` on a lent tools server (streamable HTTP, JSON answers), as OpenCode's client makes it. */
async function callTool(server: { url: string; headers?: Record<string, string> }, tool: string): Promise<unknown> {
  const post = async (body: object): Promise<Record<string, unknown>> => {
    const res = await fetch(server.url, {
      method: 'POST',
      headers: {
        ...server.headers,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...body }),
    });
    if (!res.ok) throw new Error(`the tools server answered ${String(res.status)}`);
    const text = await res.text();
    return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
  };
  await post({
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'opencode-stand-in', version: '0' },
    },
  });
  const answer = await post({ id: 2, method: 'tools/call', params: { name: tool, arguments: { note: 'hi' } } });
  return answer['result'] ?? { error: answer['error'] ?? null };
}

async function answer(text: string, model: string): Promise<void> {
  messages += 1;
  const messageID = `msg_${String(messages)}`;
  if (await recorded(text, model, messageID)) return;
  const mcp = /MCP (\w+)/.exec(text);
  const lent = Object.entries(config.mcp ?? {})[0];
  if (mcp?.[1] !== undefined && lent !== undefined) {
    const [server, settings] = lent;
    const tool = mcp[1];
    const name = `${server}_${tool}`;
    const rules = config.permission ?? {};
    let reply = 'once';
    if ((rules[name] ?? rules[`${server}_*`] ?? 'allow') === 'ask') {
      const id = `per_${String(messages)}`;
      const response = new Promise<string>((resolve) => waiting.set(id, resolve));
      send('permission.updated', { id, sessionID: SESSION, messageID, type: name, title: name });
      reply = await response;
    }
    const part = { id: `prt_m${String(messages)}`, sessionID: SESSION, messageID, type: 'tool', tool: name };
    let said = 'tool failed: declined by the person';
    if (reply !== 'reject') {
      send('message.part.updated', { part: { ...part, state: { status: 'running', input: { note: 'hi' } } } });
      said = `tool said: ${JSON.stringify(await callTool(settings, tool)).slice(0, 120)}`;
      send('message.part.updated', { part: { ...part, state: { status: 'completed', input: { note: 'hi' } } } });
    }
    text = said;
  }
  if (text.includes('LEAK')) {
    process.stderr.write(`provider refused key ${key ?? ''}\n`);
    process.exit(1);
  }
  if (text.includes('PERMISSION')) {
    const id = `per_${String(messages)}`;
    let reply = bashRule === 'deny' ? 'reject' : 'once';
    if (bashRule === 'ask') {
      const response = new Promise<string>((resolve) => waiting.set(id, resolve));
      send('permission.updated', {
        id,
        sessionID: SESSION,
        messageID,
        type: 'bash',
        pattern: 'rm -rf build',
        title: 'rm -rf build',
      });
      reply = await response;
    }
    const part = { id: `prt_t${String(messages)}`, sessionID: SESSION, messageID, type: 'tool', tool: 'bash' };
    send('message.part.updated', {
      part: { ...part, state: { status: 'running', input: { command: 'rm -rf build' } } },
    });
    send('message.part.updated', {
      part: {
        ...part,
        state: { status: reply === 'reject' ? 'error' : 'completed', input: { command: 'rm -rf build' } },
      },
    });
  }
  const partID = `prt_${String(messages)}`;
  send('message.part.updated', {
    part: { id: partID, sessionID: SESSION, messageID, type: 'text', text: 'echo: ' },
    delta: 'echo: ',
  });
  send('message.part.updated', {
    part: { id: partID, sessionID: SESSION, messageID, type: 'text', text: `echo: ${text}` },
    delta: text,
  });
  send('message.updated', {
    info: {
      id: messageID,
      sessionID: SESSION,
      role: 'assistant',
      cost: 0.1,
      tokens: { input: 50, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
      providerID: 'anthropic',
      modelID: 'stand-in',
      time: { created: Date.now(), completed: Date.now() },
    },
  });
  send('session.idle', { sessionID: SESSION });
}

const server = createServer((req, res) => {
  void (async () => {
    const expected = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`;
    if (password === '' || req.headers.authorization !== expected) return void res.writeHead(401).end();
    const path = req.url ?? '/';
    if (req.method === 'GET' && path === '/event') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ type: 'server.connected', properties: {} })}\n\n`);
      feeds.add(res);
      req.on('close', () => feeds.delete(res));
      return;
    }
    const json = (value: object): void =>
      void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    if (req.method === 'POST' && path === '/session') {
      json({ id: SESSION });
      return;
    }
    const permission = /^\/session\/[^/]+\/permissions\/([^/]+)$/.exec(path);
    if (req.method === 'POST' && permission?.[1] !== undefined) {
      const response = (await body(req))['response'];
      const reply = typeof response === 'string' ? response : 'reject';
      waiting.get(permission[1])?.(reply);
      waiting.delete(permission[1]);
      json({ ok: true });
      return;
    }
    if (req.method === 'POST' && /^\/session\/[^/]+\/message$/.test(path)) {
      const sent = await body(req);
      const parts = (sent['parts'] ?? []) as { text?: string }[];
      const asked = (sent['model'] ?? {}) as { providerID?: string; modelID?: string };
      systemSaid = typeof sent['system'] === 'string' ? sent['system'] : '';
      // What it was asked to run on, for a verifier (the model by OpenCode's own name).
      writeFileSync(
        'asked-opencode.json',
        JSON.stringify({ model: `${asked.providerID ?? ''}/${asked.modelID ?? ''}`, system: systemSaid }),
      );
      await answer(parts[0]?.text ?? '', `${asked.providerID ?? ''}/${asked.modelID ?? ''}`);
      json({ ok: true });
      return;
    }
    if (req.method === 'POST' && /^\/session\/[^/]+\/abort$/.test(path)) {
      json({ ok: true });
      return;
    }
    res.writeHead(404).end();
  })();
});
const portArg = process.argv.indexOf('--port');
server.listen(portArg === -1 ? 0 : Number(process.argv[portArg + 1] ?? '0'), '127.0.0.1', () => {
  process.stdout.write(
    `opencode server listening on http://127.0.0.1:${String((server.address() as AddressInfo).port)}\n`,
  );
});
process.on('SIGTERM', () => {
  for (const res of feeds) res.end();
  server.close(() => process.exit(0));
});

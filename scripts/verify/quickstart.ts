/**
 * verify-quickstart (ledger AR.4): docs/quickstart.md's local-mode commands run AS WRITTEN in a fresh folder.
 *
 * The block between `<!-- quickstart:local:start -->` and `<!-- quickstart:local:end -->` is run with bash in a new
 * temporary folder, with two substitutions only: `<repository>` becomes this checkout (its committed HEAD is what a
 * clone gets) and `<your key>` a made-up key. The vendor is a stand-in speaking the Messages API's streaming events on
 * 127.0.0.1 (ANTHROPIC_BASE_URL, which the quickstart names): it asks to read `notes.txt` and then answers with what
 * the tool gave back. HOME and the XDG folders point inside the temporary folder, so nothing lands in the machine's
 * own home; the pnpm store stays the machine's (a fresh store would download every package again).
 *
 * Checks:
 *   1. the block exits 0 and its answer quotes notes.txt (the CLI's own tool host read the file in local mode);
 *   2. the stand-in saw the key and the tool result, inside the untrusted envelope;
 *   3. negative control: the last command without the key fails before any request reaches the stand-in.
 *
 *   node scripts/verify/quickstart.ts      (through rq: a fresh clone and install, about 2 GB; rq --git elsewhere)
 */
import { pathToFileURL } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { REPO_ROOT } from '../lib/paths.ts';

const KEY = 'sk-quickstart-proof-0123456789';
const NOTE = 'Remember to water the plants.';

export function quickstartBlock(markdown: string): string {
  const region = /<!-- quickstart:local:start -->\s*```sh\n([\s\S]*?)```\s*<!-- quickstart:local:end -->/.exec(
    markdown,
  );
  if (region?.[1] === undefined) throw new Error('docs/quickstart.md has no quickstart:local block');
  return region[1];
}

interface Seen {
  readonly key: string | undefined;
  readonly toolResult: string | null;
}

function standIn(seen: Seen[]): (request: IncomingMessage, response: ServerResponse) => void {
  return (request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString('utf8')));
    request.on('end', () => {
      const body = JSON.parse(raw) as {
        messages: { role: string; content: { type: string; content?: unknown }[] }[];
      };
      const parts = body.messages.flatMap((message) => (Array.isArray(message.content) ? message.content : []));
      const result = parts.find((part) => part.type === 'tool_result');
      const toolResult = result === undefined ? null : JSON.stringify(result.content ?? '');
      seen.push({ key: request.headers['x-api-key'] as string | undefined, toolResult });
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (event: Record<string, unknown>): void => {
        response.write(`event: ${String(event['type'])}\ndata: ${JSON.stringify(event)}\n\n`);
      };
      send({ type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 1 } } });
      if (toolResult === null) {
        send({
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_file' },
        });
        send({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: JSON.stringify({ path: 'notes.txt' }) },
        });
        send({ type: 'content_block_stop', index: 0 });
        send({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } });
      } else {
        const text = toolResult.includes(NOTE) ? `notes.txt says: ${NOTE}` : 'I could not read it.';
        send({ type: 'content_block_start', index: 0, content_block: { type: 'text' } });
        send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
        send({ type: 'content_block_stop', index: 0 });
        send({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } });
      }
      send({ type: 'message_stop' });
      response.end();
    });
  };
}

function runBash(script: string, cwd: string, env: NodeJS.ProcessEnv): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn('bash', ['-euo', 'pipefail', '-c', script], { cwd, env });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
    child.on('close', (code) => {
      resolve({ code: code ?? 1, out });
    });
  });
}

async function main(): Promise<void> {
  const block = quickstartBlock(readFileSync(path.join(REPO_ROOT, 'docs/quickstart.md'), 'utf8'));
  const script = block.replaceAll('<repository>', JSON.stringify(REPO_ROOT)).replaceAll('<your key>', KEY);
  const store = execFileSync('pnpm', ['store', 'path'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  const seen: Seen[] = [];
  const server = createServer(standIn(seen));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const fresh = mkdtempSync(path.join(tmpdir(), 'quickstart-'));
  const home = path.join(fresh, 'home');
  const env: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'],
    LANG: 'C.UTF-8',
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_STATE_HOME: path.join(home, '.local/state'),
    XDG_DATA_HOME: path.join(home, '.local/share'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    npm_config_store_dir: store,
    ANTHROPIC_BASE_URL: baseUrl,
    CI: '1',
  };
  let failed = 0;
  const check = (ok: boolean, what: string): void => {
    process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${what}\n`);
    if (!ok) failed += 1;
  };
  try {
    execFileSync('mkdir', ['-p', home]);
    const run = await runBash(script, fresh, env);
    check(run.code === 0, `the quickstart block exits 0 (exit ${String(run.code)})`);
    check(run.out.includes(`notes.txt says: ${NOTE}`), 'its answer quotes notes.txt (read by the local tool host)');
    if (run.code !== 0 || !run.out.includes(NOTE)) process.stdout.write(run.out.slice(-4000));
    check(
      seen.length === 2 && seen.every((call) => call.key === KEY),
      `the stand-in saw two calls with the key (${String(seen.length)})`,
    );
    const result = seen[1]?.toolResult ?? '';
    check(
      result.includes(NOTE) && /untrusted/i.test(result),
      'the tool result reached it inside the untrusted envelope',
    );

    // Negative control: the last command without the key.
    const last = script.trim().split('\n').at(-1) ?? '';
    const before = seen.length;
    const refused = await runBash(`cd my-project && unset ANTHROPIC_API_KEY && ${last}`, fresh, env);
    check(
      refused.code !== 0 && seen.length === before,
      'without the key it fails and sends nothing (negative control)',
    );
  } finally {
    server.close();
    rmSync(fresh, { recursive: true, force: true });
  }
  process.stdout.write(failed === 0 ? 'verify-quickstart: PASS\n' : `verify-quickstart: ${String(failed)} FAILED\n`);
  process.exit(failed === 0 ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();

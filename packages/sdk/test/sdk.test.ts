/**
 * The SDK in Node: the typed API over the mock transport, the "remote model, local tools" turn against real tool
 * hosts (the Node host on a folder seeded with the sample project, and the in-memory host), and the HTTP
 * transport's launch-token bearer and redacted logging.
 */
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../tool-host/src/memory/index.ts';
import { createNodeToolHost } from '../../tool-host/src/node/index.ts';
import { SAMPLE_FILES, SAMPLE_TEST_RULES } from '../../../src/mocks/code/sample-project.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import {
  createClient,
  httpTransport,
  mockTransport,
  partsOf,
  runAgentTurn,
  SdkError,
  type SdkClient,
  type StreamLifecycleEvent,
} from '../src/index.ts';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
}, 60_000);

function mockClient(): SdkClient {
  const client = createClient(mockTransport());
  cleanups.push(() => {
    client.dispose();
  });
  return client;
}

describe('the typed API over the mock transport', () => {
  it('calls endpoints and maps refusals to SdkError with the contract envelope', async () => {
    const client = mockClient();
    const projects = await client.api.listCodeProjects({ limit: 5 });
    expect(projects.data[0]?.id).toBe(SAMPLE_PROJECT_ID);
    const error = await client.api.getCodeProject('missing').catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(SdkError);
    expect((error as SdkError).body.code).toBe('not_found');
  });
});

describe('remote model, local tools', () => {
  it('a client-hosted turn runs every tool on the local Node host and fixes the real files', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'sdk-local-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    for (const [rel, content] of Object.entries(SAMPLE_FILES)) {
      await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
      await writeFile(path.join(root, rel), content);
    }
    // The local host can't run vitest here; the sample's rule-based runner stands in as the test command.
    const host = await createNodeToolHost({ root, permissions: { mode: 'bypass', allowBypass: true }, git: false });
    cleanups.push(() => host.dispose());
    const client = mockClient();
    const session = await client.api.startCodeSession(SAMPLE_PROJECT_ID, { toolHost: 'client', toolsets: ['files'] });
    const tools: string[] = [];
    let text = '';
    const outcome = await runAgentTurn(client, {
      sessionId: session.id,
      content: 'fix the failing test',
      toolHost: host,
      onEvent: (event: StreamLifecycleEvent) => {
        if (event.type === 'tool.request') tools.push(event.call.tool);
      },
      onText: (delta) => {
        text += delta;
      },
    });
    expect(outcome.kind).toBe('completed');
    expect(tools).toEqual(['fs.read', 'fs.read', 'checkpoint.create', 'fs.read', 'fs.edit']);
    expect(await readFile(path.join(root, 'src/math.ts'), 'utf8')).toContain('return a + b;');
    expect(partsOf(outcome).find((part) => part.type === 'file_edit')).toMatchObject({ status: 'applied' });
    expect(text).toContain('Running tests is turned off');
    expect(host.audit.entries().map((entry) => entry.tool)).toEqual(tools);
  });

  it('the local host decides permissions: a denied edit comes back to the agent as rejected', async () => {
    const host = createMemoryToolHost({
      files: SAMPLE_FILES,
      tests: { command: 'pnpm test', rules: SAMPLE_TEST_RULES },
      permissions: { mode: 'ask', ask: () => Promise.resolve('deny') },
    });
    const client = mockClient();
    const session = await client.api.startCodeSession(SAMPLE_PROJECT_ID, { toolHost: 'client' });
    const outcome = await runAgentTurn(client, {
      sessionId: session.id,
      content: 'fix the failing test',
      toolHost: host,
    });
    expect(partsOf(outcome).find((part) => part.type === 'file_edit')).toMatchObject({ status: 'rejected' });
    expect(host.fs.text('src/math.ts')).toContain('return a - b;');
  });
});

describe('the HTTP transport', () => {
  const LAUNCH = 'secret-launch-token-'.padEnd(64, '0');
  const unauthorized = () =>
    Response.json(
      { error: { code: 'unauthorized', message: 'wrong token', retryable: false, requestId: 'r' } },
      { status: 401 },
    );

  it("sends the engine's launch token on every request and never logs it", async () => {
    const lines: string[] = [];
    const seen: (string | null)[] = [];
    const transport = await httpTransport({
      baseUrl: 'http://127.0.0.1:41234',
      token: LAUNCH,
      logger: (line) => lines.push(line),
      fetch: (_url, init) => {
        seen.push(new Headers(init.headers).get('authorization'));
        return Promise.resolve(Response.json({ data: [], prevCursor: null, nextCursor: null }));
      },
    });
    const client = createClient(transport);
    cleanups.push(() => {
      client.dispose();
    });
    await client.api.listCodeProjects({ limit: 5, after: 'cursor-with-secret' });
    await client.api.listCodeProjects({ limit: 1 });
    await client.settled();
    expect(seen).toEqual([`Bearer ${LAUNCH}`, `Bearer ${LAUNCH}`]);
    expect(lines.join('\n')).not.toMatch(/secret/);
  });

  it('a refused token is a refusal: no refresh is tried, the 401 reaches the caller (L.13)', async () => {
    const paths: string[] = [];
    const client = createClient(
      await httpTransport({
        baseUrl: 'http://127.0.0.1:41234',
        token: LAUNCH,
        fetch: (url) => {
          paths.push(url.pathname);
          return Promise.resolve(unauthorized());
        },
      }),
    );
    cleanups.push(() => {
      client.dispose();
    });
    const error = await client.api.listCodeProjects({ limit: 1 }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(SdkError);
    expect((error as SdkError).body.code).toBe('unauthorized');
    expect(paths).toEqual(['/v1/code/projects']);
  });
});

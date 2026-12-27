/**
 * verify-workflows' stack (A4g.7): the code module's real stack (../code/real-stack.ts: a throwaway SQLite file, the
 * local engine on loopback, a runner on this machine's Docker with the coding image, a sample project), an HTTP
 * client carrying the launch token, the one person's principal for the service calls the mutants need, and a scripted model the session hosting
 * hands every agent step (so no vendor is called), which records each call's prompt and tier.
 *
 * A4g.12's placement proof needs a SECOND machine: `startSecondRunner` dials one more real runner on this machine's
 * Docker into the same server (its own id and secret, its own containers), so a placement policy can move a job from
 * one runner to the other.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import type { Kysely } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { detectCapabilities } from '../../../runner/src/capabilities.ts';
import { parseConfig } from '../../../runner/src/config.ts';
import { Dialback } from '../../../runner/src/dialback.ts';
import { socketEngine } from '../../../runner/src/engine.ts';
import { resolveRoot } from '../../../runner/src/paths.ts';
import { Runner } from '../../../runner/src/runner.ts';
import { startCodeStack, type CodeStack } from '../code/real-stack.ts';
import { sandboxesOf } from '../sandboxes/module.ts';
import { setSessionHosting } from '../sessions/hosting.ts';

export interface ModelCall {
  readonly prompt: string;
  readonly tier: string | null;
}

export interface Fixture {
  readonly stack: CodeStack;
  readonly services: AppServices;
  readonly principal: Principal;
  readonly projectId: string;
  readonly calls: ModelCall[];
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  http<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; body: T }>;
  as<T>(fn: (db: Kysely<CoreTables>) => Promise<T>): Promise<T>;
}

/** Answers every step `answer: <prompt>`; a prompt containing `stable` answers the same thing every round. */
function scriptedModel(calls: ModelCall[]): ModelPort {
  return {
    async *stream(request: ModelRequest) {
      await Promise.resolve();
      const first = request.messages[0]?.content[0];
      const prompt = first?.type === 'text' ? first.text : '';
      calls.push({ prompt, tier: request.tier?.tier ?? null });
      yield { type: 'text.delta' as const, text: `answer: ${prompt}` };
      yield {
        type: 'done' as const,
        stopReason: 'end_turn' as const,
        modelId: `scripted-${request.tier?.tier ?? 'standard'}`,
        tier: request.tier?.tier ?? null,
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
        hops: [],
      };
    },
  };
}

export async function startFixture(): Promise<Fixture> {
  const stack = await startCodeStack({});
  const services = stack.server.built.services;
  const calls: ModelCall[] = [];
  const model = scriptedModel(calls);
  setSessionHosting(services, {
    model: () => model,
    toolHost: () => Promise.reject(new Error('verify-workflows opens no tool host')),
  });
  const token = stack.token;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  const http = async <T>(method: 'GET' | 'POST', path: string, body?: unknown) => {
    const response = await fetch(`${stack.url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as T };
  };
  const principal = await stack.principal();
  const orgId = principal.org?.id ?? null;
  return {
    stack,
    services,
    principal,
    projectId: stack.project.id,
    calls,
    http,
    as: (fn) => withTenant(services.db, { userId: principal.userId, orgId }, fn),
  };
}

export interface SecondRunner {
  readonly id: string;
  stop(): Promise<void>;
}

/** One more real runner on this machine's Docker, dialled into the stack's server (A4g.12's second machine). */
export async function startSecondRunner(fixture: Fixture, id = 'code-stack-2'): Promise<SecondRunner> {
  const services = fixture.services;
  const secret = randomBytes(24).toString('hex');
  // The server reads a runner's secret when it dials in; this one is the proof's, for the proof's server only.
  Object.assign(services.config.RUNNER_SECRETS, { [id]: secret });
  const socket = '/var/run/docker.sock';
  const digests = JSON.parse(
    execFileSync('docker', ['image', 'inspect', 'cc-sandbox-node:24', '--format', '{{json .RepoDigests}}'], {
      encoding: 'utf8',
    }),
  ) as string[];
  const digest = digests[0];
  if (digest === undefined) throw new Error('cc-sandbox-node:24 has no digest');
  const engine = socketEngine(socket);
  const config = parseConfig({
    runnerId: id,
    hubUrl: `${fixture.stack.url.replace(/^http/, 'ws')}/v1/runner/link`,
    socketPath: socket,
    projectRoot: services.config.PROJECTS_ROOT,
    sandboxUid: process.getuid?.() ?? 1000,
    sandboxGid: process.getgid?.() ?? 1000,
    images: { node: digest },
    profiles: { code: { image: 'node', memoryMiB: 512, cpus: 1, pids: 256, tmpMiB: 64 } },
  });
  const link: { dialback: Dialback | null } = { dialback: null };
  const runner = new Runner(config, {
    engine,
    capabilities: detectCapabilities(await engine.info(), await engine.version()),
    realRoot: await resolveRoot(services.config.PROJECTS_ROOT),
    emit: (event) => link.dialback?.push(event),
    emitStream: (frame) => link.dialback?.pushStream(frame),
  });
  const dialback = new Dialback({ url: config.hubUrl, runnerId: id, secret, runner, log: () => undefined });
  link.dialback = dialback;
  runner.start();
  dialback.connect();
  for (let waited = 0; sandboxesOf(services)?.isConnected(id) !== true; waited += 100) {
    if (waited > 10_000) throw new Error('the second runner did not connect');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return {
    id,
    async stop() {
      dialback.close();
      runner.stopTimers();
      for (const sandbox of await runner.list()) await runner.remove(sandbox.sandboxId).catch(() => undefined);
    },
  };
}

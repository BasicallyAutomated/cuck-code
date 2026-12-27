/**
 * verify-run-on-machine-shell (apphost, one chat, 2026-11-20). An AutoHUB agent before 0.1.70 has no tool-host
 * worker: it takes a tool lease and closes it before its hello. `run_on_machine` in its default mode used to answer
 * "cannot take tool calls yet … run the command as a shell instead" and leave the model to retry with `shell: true`.
 * Now it runs the command as a shell itself, through the same gate a shell takes, and says so.
 *
 * The real local engine (SQLite, loopback) linked to a stand-in hub speaking 2.1 with L.20's frames, offering one
 * agent with the relay and SSH roads whose tool host is missing (./testing/stand-in-agents.ts `toolHost: false`). The
 * tool is the real `run_on_machine` over the real machines port, run through the runtime's real tool step under Ask
 * first (every non-read asks the person).
 *
 *   §1  the first call (default mode, a folder given): the tool lease closes, the person is asked AGAIN for the same
 *       command as a shell (the card says "as a shell" and why), the shell runs on the agent's SSH, and the result
 *       says "ran as a shell"
 *   §2  list_machines still offers its tool calls: a worker turning a session down is about that folder, never
 *       remembered as "no worker" (2026-11-28; the old mark is this section's negative control)
 *   §3  known before the gate: a default call with no folder (the agent has none) is asked about ONCE, already as a
 *       shell, and runs
 *   §4  the person declines the shell: nothing runs on the agent
 *
 * Negative control: on the base (cc/chatagent at 5477687b) §1 answers "refused" and nothing runs.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newWatch } from '../../../packages/agent-runtime/src/loop/watch.ts';
import { runTool } from '../../../packages/agent-runtime/src/loop/tool-step.ts';
import { done, fakePorts, scriptedModel } from '../../../packages/agent-runtime/src/testing/index.ts';
import { toolset } from '../../../packages/agent-runtime/src/tools/machines/index.ts';
import type { ActionRequest, AgentSession } from '../../../packages/agent-runtime/src/types.ts';
import type { PermissionDecision } from '../../../packages/tool-host/src/protocol/index.ts';
import type { AppLinkLeaseOpen, AppLinkLeaseFrame } from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkStatus, MachineEntry, MachinesData } from '../../../src/api/contract/index.ts';
import { loadConfig } from '../../core/config.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { appLinkSeams, resetAppLinkSeams } from '../app-link/seams.ts';
import { StandInHub } from '../app-link/testing/stand-in-hub.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { hubMachineId } from './hub-agents.ts';
import { machinesToolPortOf } from './module.ts';
import { StandInAgents } from './testing/stand-in-agents.ts';

const TOKEN = randomBytes(24).toString('hex');
const OLD = 'agent-old';
const idOld = hubMachineId(OLD);

const session: AgentSession = {
  id: 's-shell',
  projectId: 'p1',
  profile: 'code',
  mode: 'ask',
  parentId: null,
  subagent: null,
  title: 't',
  status: 'idle',
  ledger: { kind: 'session', projectId: 'p1', sessionId: 's-shell' },
  createdAt: 0,
  updatedAt: 0,
};

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

describe('verify-run-on-machine-shell: an agent without the tool-host worker runs the command as a shell', () => {
  let dir: string;
  let root: string;
  let hub: StandInHub;
  let server: RunningServer;
  let agents: StandInAgents;

  function policy(open: AppLinkLeaseOpen): AppLinkLeaseFrame {
    return { type: 'lease', leaseId: open.leaseId, status: 'granted', level: open.level, route: 'relay' };
  }

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  async function local<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    const res = await fetch(`${server.url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, json: (text === '' ? null : JSON.parse(text)) as T };
  }

  /** One call of a machines tool through the runtime's tool step, under Ask first, answering the person's prompts. */
  async function call(name: string, input: unknown, answer: PermissionDecision = 'allow_once') {
    const port = machinesToolPortOf(server.built.services, LOCAL_USER_ID);
    if (port === undefined) throw new Error('no machines port');
    const ports = { ...fakePorts({ model: scriptedModel([[done('end_turn')]]) }), machines: port };
    const tools = toolset.create({ ports, jsonSchemaOf: () => ({}) });
    const asked: ActionRequest[] = [];
    const step = await runTool({
      ports,
      tools,
      journal: null,
      session,
      call: { id: `c-${String(Date.now())}`, name, input },
      io: {
        emit: () => undefined,
        askPerson: (request) => {
          asked.push(request);
          return Promise.resolve(answer);
        },
      },
      turnId: 't1',
      signal: new AbortController().signal,
      recent: [],
      task: 'check the old box',
      watch: newWatch(),
    });
    return { step, asked };
  }

  beforeAll(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), 'verify-run-on-machine-shell-')));
    root = join(dir, 'agent-old');
    await mkdir(root, { recursive: true });
    appLinkSeams.reconnectDelayMs = () => 40;
    hub = new StandInHub({
      apiVersion: '2.1',
      heartbeatMs: 150,
      capabilities: ['projects', 'sessions', 'machines', 'hubMachines', 'leases'],
    });
    hub.leasePolicy = policy;
    await hub.start();
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: process.env['T1_LOG'] ?? 'silent',
      HOST: '127.0.0.1',
      PORT: '0',
      LOCAL_TOKEN: TOKEN,
      DATABASE_URL: `sqlite:${join(dir, 'local.db')}`,
      SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
      MAIL_DRIVER: 'memory',
      JOBS_ENABLED: 'false',
      RATE_LIMIT_PER_MINUTE: '0',
      RATE_LIMIT_AUTH_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
      LAN_BIND: '127.0.0.1',
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      LAN_STATE_FILE: join(dir, 'lan.json'),
      WORKER_GATEWAY_BIND: '127.0.0.1',
      WORKER_GATEWAY_PORT: '0',
      LOCAL_SANDBOX: 'off',
    });
    server = await startServer(config, LOCAL_MODULES);
    agents = new StandInAgents(hub, () => server.url, [
      { agentId: OLD, root, fingerprint: 'f'.repeat(64), runner: null, toolHost: false },
    ]);
    hub.offerMachines([
      {
        agentId: OLD,
        name: 'Old box',
        platform: 'linux',
        online: true,
        maxLevel: 'full',
        routes: ['relay', 'ssh'],
        fingerprint: 'f'.repeat(64),
      },
    ]);
    const paired = await local<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
    expect(paired.status, JSON.stringify(paired.json)).toBe(200);
    await until('the agent to appear', async () =>
      (await local<MachinesData>('GET', '/v1/machines')).json.machines.some((m) => m.id === idOld),
    );
    // A shell is Full: the machine's ceiling allows it (the shell's own rule, unchanged by the fallback).
    expect((await local<MachineEntry>('PATCH', `/v1/machines/${idOld}`, { ceiling: 'full' })).json.level).toBe('full');
  }, 90_000);

  afterAll(async () => {
    resetAppLinkSeams();
    await agents.close();
    await server.stop();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
  }, 60_000);

  it('§1 default mode: the tool call finds no tool host, the shell runs on the one card already answered, and says so', async () => {
    const { step, asked } = await call('run_on_machine', {
      machineId: idOld,
      command: 'echo from-old > first.txt; echo ok',
      folder: root,
    });
    expect(step.outcome, JSON.stringify(step.outcome)).toMatchObject({
      ok: true,
      value: {
        output: 'ok\n',
        exitCode: 0,
        ranAs: 'shell',
        note: expect.stringContaining('ran as a shell: the agent’s worker refused a session in that folder') as string,
      },
    });
    expect(await readFile(join(root, 'first.txt'), 'utf8')).toBe('from-old\n');
    // Asked once: the tool call (Direct: the agent places no sandboxes, and its card says so). One card per call
    // (c4af93a9): the person already allowed THIS command on this machine, and only how it runs changed (as a shell),
    // which the machine's own level still governs, so the shell is not asked about again. The note says it ran as one.
    expect(asked.map((request) => request.target)).toEqual([
      `echo from-old > first.txt; echo ok (on ${idOld}, directly (no sandbox))`,
    ]);
    expect(agents.sshRuns.map((run) => run.command)).toEqual(['echo from-old > first.txt; echo ok']);
  }, 60_000);

  // 2026-11-28: a worker turning down a session is about that folder, never remembered as "no worker" (a tool road
  // is offered only to an agent with the worker); its tool calls stay offered, in a folder it takes.
  it('§2 list_machines still offers its tool calls after one was turned down', async () => {
    const { step } = await call('list_machines', { machineId: idOld });
    expect(step.outcome).toMatchObject({
      ok: true,
      value: {
        machines: [
          {
            machineId: idOld,
            reachedBy: 'autohub',
            modes: ['tools', 'shell'],
            toolsNeedFolder: true,
            noToolsBecause: null,
          },
        ],
      },
    });
  });

  it('§3 known before the gate: no folder, asked once already as a shell, and it runs', async () => {
    const opens = hub.leaseOpens.length;
    const { step, asked } = await call('run_on_machine', { machineId: idOld, command: 'echo second' });
    expect(step.outcome).toMatchObject({ ok: true, value: { output: 'second\n', ranAs: 'shell' } });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.target).toMatch(/^echo second \(on hub-[^,]+, as a shell: no folder was given/);
    // No tool lease was tried: only the shell's Full lease.
    expect(hub.leaseOpens.slice(opens).map((open) => open.level)).toEqual(['full']);
  }, 60_000);

  it('§4 the person declines the shell: nothing runs on the agent', async () => {
    const before = agents.sshRuns.length;
    const { step, asked } = await call('run_on_machine', { machineId: idOld, command: 'echo never' }, 'deny');
    expect(asked).toHaveLength(1);
    expect(step.decision).toBe('refused');
    expect(step.outcome.ok).toBe(false);
    expect(agents.sshRuns.length).toBe(before);
  }, 30_000);
});

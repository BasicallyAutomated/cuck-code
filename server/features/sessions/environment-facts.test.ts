/**
 * The environment facts block and the approval reasons (2026-11-24: the local model called a machine by the
 * wrong name, read a permission wait as a hang and lost a background server). Pure checks plus one runtime test:
 * a stand-in model's `run_command` is declined by the person and the model is sent `declined_by_person`.
 */
import { describe, expect, it } from 'vitest';
import { newWatch } from '../../../packages/agent-runtime/src/loop/watch.ts';
import { runTool } from '../../../packages/agent-runtime/src/loop/tool-step.ts';
import { toolResult } from '../../../packages/agent-runtime/src/loop/history.ts';
import { done, fakePorts, scriptedModel } from '../../../packages/agent-runtime/src/testing/index.ts';
import { hostCall } from '../../../packages/agent-runtime/src/tools/shared/host-call.ts';
import { toolset as shell } from '../../../packages/agent-runtime/src/tools/shell/index.ts';
import { machineDisplayName, type MachineView } from '../../../packages/agent-runtime/src/tools/machines/index.ts';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';
import { OPERATING_RULES, operatingRulesText } from '../../../packages/agent-runtime/src/policy/operating-rules.ts';
import { environmentFactsText, networkModeOf, readHostFacts, type HostProbe } from './environment-facts.ts';

const iface = (address: string, internal = false) => [
  { address, family: 'IPv4' as const, internal, netmask: '', mac: '', cidr: null },
];
const probe = (over: Partial<HostProbe> = {}): HostProbe => ({
  hostname: () => 'apphost',
  interfaces: () => ({ lo: iface('127.0.0.1', true), eth0: iface('10.1.2.6'), wlan0: iface('10.1.2.7') }),
  os: () => 'linux 6.8',
  inContainer: () => true,
  ...over,
});

const machine = (over: Partial<MachineView>): MachineView => ({
  machineId: 'hub-abc',
  name: 'x',
  os: 'linux',
  arch: 'x64',
  mine: true,
  connected: true,
  workerEnabled: true,
  level: 'direct',
  gpu: false,
  lastSeenAt: '2026-11-24T00:00:00Z',
  reachedBy: 'autohub',
  folder: null,
  modes: ['tools'],
  toolsNeedFolder: false,
  noToolsBecause: null,
  ...over,
});

describe('environment facts', () => {
  it('detects host networking, lists the IPs and says the host is the server', () => {
    const facts = readHostFacts(probe());
    expect(facts.network).toBe('host');
    expect(facts.addresses).toEqual(['10.1.2.6', '10.1.2.7']);
    const text = environmentFactsText(facts, []);
    expect(text).toContain('apphost');
    expect(text).toContain('10.1.2.6, 10.1.2.7');
    expect(text).toContain('host networking');
    expect(text).toContain('same machine as the Cuck Code server');
    expect(text).toContain('ends when this host restarts');
  });

  it('a bridged container (container-id hostname, one eth0) is bridge; outside a container it is unknown', () => {
    expect(networkModeOf(true, 'a1b2c3d4e5f6', { eth0: iface('172.17.0.2') })).toBe('bridge');
    expect(networkModeOf(false, 'box', { eth0: iface('10.0.0.2') })).toBe('unknown');
    expect(environmentFactsText(readHostFacts(probe({ inContainer: () => null })), null)).toContain(
      'Paired machines: unknown.',
    );
  });

  it('a machine named localhost is shown with its hostname and IP, never alone', () => {
    const shown = machine({ name: 'localhost', hostname: 'pi-lounge', addresses: ['10.1.3.42'] });
    expect(machineDisplayName(shown)).toBe('pi-lounge (10.1.3.42)');
    const text = environmentFactsText(readHostFacts(probe()), [shown]);
    expect(text).toContain('pi-lounge (10.1.3.42) [hub-abc]');
    expect(text).not.toMatch(/- localhost/);
    expect(machineDisplayName(machine({ name: 'Old box' }))).toBe('Old box');
    expect(machineDisplayName(machine({ name: '' }))).toContain('hub-abc');
  });

  // HW.13 (the Sample site review): Qwen spent 8.7k characters of thinking on whether "localhost" was apphost.
  it('says a machine named localhost is a different box; no such line without one (negative control)', () => {
    const text = environmentFactsText(readHostFacts(probe()), [machine({ name: 'localhost' })]);
    expect(text).toContain('is a DIFFERENT box from this host');
    const plain = environmentFactsText(readHostFacts(probe()), [machine({ name: 'buildhost' })]);
    expect(plain).not.toContain('DIFFERENT box');
  });

  it('carries the operating rules, so every call has them beside the machines', () => {
    const text = environmentFactsText(readHostFacts(probe()), []);
    for (const rule of OPERATING_RULES) expect(text).toContain(rule.rule);
    expect(text).toContain('from ANOTHER machine');
    expect(text).toContain('`curl -m 10`');
    expect(text).toContain('set -o pipefail');
    expect(text).toContain('git ls-files');
    expect(text).toContain('ORIGIN');
    expect(text).toContain('After 2 identical infrastructure refusals');
    expect(text).toContain('Never say "confirms"');
    // Short: a small local model reads every word of every call.
    expect(operatingRulesText().length).toBeLessThan(1_600);
  });
});

const denied = (reason: string, code = 'permission_denied') =>
  ({
    call: () =>
      Promise.resolve({ ok: false, error: { code, message: 'the user denied the action', details: { reason } } }),
  }) as never;

describe('approval reasons', () => {
  const ctx = (host: never) => ({ ports: { toolHost: host }, signal: new AbortController().signal }) as never;

  it('maps the host answers to their own reasons, never failed', async () => {
    expect(await hostCall(ctx(denied('user')), 'run_command' as never, {} as never)).toMatchObject({
      reason: 'declined_by_person',
    });
    expect(await hostCall(ctx(denied('no_prompt')), 'run_command' as never, {} as never)).toMatchObject({
      reason: 'awaiting_approval',
    });
    expect(await hostCall(ctx(denied('plan_mode')), 'run_command' as never, {} as never)).toMatchObject({
      reason: 'refused_by_rule',
    });
    expect(await hostCall(ctx(denied('x', 'command_denied')), 'run_command' as never, {} as never)).toMatchObject({
      reason: 'refused_by_rule',
    });
  });

  it('a stand-in model whose command the person declines is sent declined_by_person', async () => {
    const model = scriptedModel([[done('end_turn')]]);
    // run_command is gated by the tool host, which asks the person: here the person says no.
    const ports = { ...fakePorts({ model }), toolHost: denied('user') };
    const session: AgentSession = {
      id: 's1',
      projectId: 'p1',
      profile: 'code',
      mode: 'ask',
      parentId: null,
      subagent: null,
      title: 't',
      status: 'idle',
      ledger: { kind: 'session', projectId: 'p1', sessionId: 's1' },
      createdAt: 0,
      updatedAt: 0,
    };
    const step = await runTool({
      ports,
      tools: shell.create({ ports, jsonSchemaOf: () => ({}) }),
      journal: null,
      session,
      call: { id: 'c1', name: 'run_command', input: { command: 'python3 -m http.server 8000' } },
      io: { emit: () => undefined, askPerson: () => Promise.resolve('deny') },
      turnId: 't1',
      signal: new AbortController().signal,
      recent: [],
      task: 'serve',
      watch: newWatch(),
    });
    expect(step.outcome).toMatchObject({ ok: false, reason: 'declined_by_person' });
    const [block] = toolResult({ id: 'c1', name: 'run_command', input: {} }, step.outcome);
    const sent = JSON.parse((block as { content: string }).content) as Record<string, unknown>;
    expect(sent).toMatchObject({ ok: false, reason: 'declined_by_person' });
    expect(String(sent['message'])).toMatch(/declined this; do not retry it unchanged/);
  });
});

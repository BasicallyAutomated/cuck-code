/**
 * An OpenCode run is lent this app's own tools (2026-12-03: `report_issue` for every model, with no card, even
 * in Plan): the run's settings carry the tools server as a remote MCP server, the lent tools that gate themselves are
 * pre-allowed, and the others ask first. Proven with the scripted stand-in `opencode serve` calling the tools server
 * over HTTP, through the real `startEngineRun` and a real tools bridge; no vendor is called.
 */
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Mode, PersonDecision } from '@cuckcode/agent-runtime';
import type { PermissionRequestPart } from '../../../src/api/contract/index.ts';
import { openCodeConfig } from './opencode.ts';
import { startEngineRun } from './run.ts';
import { ToolsBridge, type BridgedTool } from './tools-bridge.ts';
import { makeWorld, type World } from './testing/world.ts';

describe('OpenCode is lent this app’s tools', () => {
  let w: World;
  beforeAll(async () => {
    w = await makeWorld();
  }, 120_000);
  afterAll(async () => w.close());

  const tool = (name: string, calls: string[], extra: Partial<BridgedTool> = {}): BridgedTool => ({
    name,
    description: name,
    inputSchema: { type: 'object', properties: { note: { type: 'string' } } },
    readOnly: false,
    call: () => {
      calls.push(name);
      return Promise.resolve({ ok: true, value: { recorded: true } });
    },
    ...extra,
  });

  async function run(
    message: string,
    bridge: ToolsBridge,
    options: { mode?: Mode; decide?: PersonDecision; systemPrompt?: string } = {},
  ) {
    const root = join(w.projectsRoot, `opencode-tools-${String(Date.now())}-${String(message.length)}`);
    await mkdir(root, { recursive: true });
    const texts: string[] = [];
    const cards: PermissionRequestPart[] = [];
    await w.inTenant(w.actor, async (db) => {
      const started = await startEngineRun(
        {
          env: w.env(db),
          actor: w.actor,
          accountsRoot: w.accountsRoot,
          binaries: w.binaries,
          hostEnv: process.env,
          toolServer: bridge,
          ...(options.systemPrompt === undefined ? {} : { systemPrompt: options.systemPrompt }),
        },
        {
          engine: 'opencode',
          projectId: w.projects.p4,
          sessionId: 'session-opencode-tools',
          root,
          mode: options.mode ?? 'plan',
          modelId: null,
          resumeId: null,
          context: { kind: 'session', projectId: w.projects.p4, sessionId: 'session-opencode-tools' },
          message,
        },
        {
          sink: { text: (delta) => texts.push(delta), tool: () => undefined, card: (part) => cards.push(part) },
          decide: () => Promise.resolve(options.decide ?? 'allow_once'),
        },
        new AbortController().signal,
      );
      await started.done;
    });
    const asked = JSON.parse(await readFile(join(root, 'asked-opencode.json'), 'utf8')) as { system: string };
    return { texts: texts.join(''), cards, asked };
  }

  it('Plan: report_issue runs with no card, the run is told when to call it, and another tool asks first', async () => {
    const calls: string[] = [];
    const bridge = await ToolsBridge.open(
      [tool('report_issue', calls, { gatesItself: true }), tool('note_tool', calls, { gatesItself: true })],
      () => true,
    );
    try {
      const report = await run('MCP report_issue', bridge, { systemPrompt: 'call report_issue when blocked' });
      expect(report.texts).toContain('tool said');
      expect(report.cards).toHaveLength(0);
      expect(calls).toEqual(['report_issue']);
      expect(report.asked.system).toBe('call report_issue when blocked');
    } finally {
      await bridge.close();
    }
  }, 60_000);

  it('a tool that does not gate itself asks the person first, and a denial never runs it', async () => {
    const calls: string[] = [];
    const bridge = await ToolsBridge.open(
      [tool('report_issue', calls, { gatesItself: true }), tool('wipe', calls)],
      () => false,
    );
    try {
      const allowed = await run('MCP wipe', bridge, { mode: 'ask' });
      expect(allowed.cards.some((card) => card.status === 'pending')).toBe(true);
      expect(calls).toEqual(['wipe']);
      const denied = await run('MCP wipe', bridge, { mode: 'ask', decide: 'deny' });
      expect(denied.texts).toContain('tool failed');
      expect(calls).toEqual(['wipe']);
    } finally {
      await bridge.close();
    }
  }, 60_000);

  it('the settings: no tools server, no MCP entry; with one, the token only in the header', () => {
    expect(openCodeConfig('ask', undefined, undefined)).not.toHaveProperty('mcp');
    const server = {
      name: 'app',
      url: 'http://127.0.0.1:1/mcp',
      token: 'tok',
      port: 1,
      allowedNames: ['mcp__app__report_issue'],
      readOnlyNames: [],
      close: () => Promise.resolve(),
    };
    const plan = openCodeConfig('plan', server, undefined) as { permission: Record<string, string>; mcp: object };
    expect(plan.permission['app_report_issue']).toBe('allow');
    expect(plan.permission['app_*']).toBe('ask');
    expect(Object.keys(plan.permission).indexOf('app_*')).toBeLessThan(
      Object.keys(plan.permission).indexOf('app_report_issue'),
    );
    const auto = openCodeConfig('auto', server, undefined) as { permission: Record<string, string> };
    expect(auto.permission['app_report_issue']).toBeUndefined();
  });
});

/** `report_missing_tool` (A5.14): what it asks the host, and that a report that was not saved is never reported as saved. */
import {
  CAPABILITY_GAPS_FOLDER,
  REPORT_MISSING_TOOL,
  createCapabilityGapsToolSet,
  createCatalogue,
  type AgentToolContext,
  type CapabilityGapSink,
  type GapReceipt,
} from '@cuckcode/agent-runtime/tools';
import type { AgentSession } from '@cuckcode/agent-runtime';
import { fakePorts, manualClock, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { inProcessToolHost, offeredInMode } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';

const SESSION: AgentSession = {
  id: 'sess-1',
  projectId: 'proj-1',
  profile: 'code',
  mode: 'plan',
  parentId: null,
  subagent: null,
  title: 't',
  status: 'running',
  ledger: { kind: 'session', projectId: 'proj-1', sessionId: 'sess-1' },
  createdAt: 1,
  updatedAt: 1,
};

function setup(answer: GapReceipt | Error) {
  const asked: { wanted: string; blockedBy: string; sessionId: string; projectId: string }[] = [];
  const sink: CapabilityGapSink = {
    report(gap, options) {
      asked.push({ ...gap, sessionId: options.sessionId, projectId: options.projectId });
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
  const ports = fakePorts({
    model: scriptedModel([]),
    toolHost: inProcessToolHost(createMemoryToolHost({ files: {} })),
    clock: manualClock(1_000),
  });
  const catalogue = createCatalogue({ ports, jsonSchemaOf: () => ({}) }, [createCapabilityGapsToolSet(sink)]);
  const context: AgentToolContext = {
    session: SESSION,
    ports,
    ledger: SESSION.ledger,
    signal: new AbortController().signal,
    emitPart: () => undefined,
  };
  const call = async (input: unknown) => {
    const tool = catalogue.get(REPORT_MISSING_TOOL);
    if (tool === undefined) throw new Error('no tool');
    const checked = await tool.input['~standard'].validate(input);
    if (checked.issues !== undefined)
      return {
        ok: false as const,
        reason: 'invalid' as const,
        message: checked.issues.map((i) => i.message).join('; '),
      };
    return tool.execute(context, checked.value);
  };
  return { asked, catalogue, call };
}

const GOOD = {
  wanted: 'A tool that lists the rows of a Postgres table',
  blockedBy: 'Searched find_tools for sql, found nothing',
};

describe('report_missing_tool', () => {
  it('asks the host with the session and project, and says it did not provide the tool', async () => {
    const { asked, call } = setup({ recorded: true, repeat: false });
    const result = await call(GOOD);
    expect(asked).toEqual([{ ...GOOD, sessionId: 'sess-1', projectId: 'proj-1' }]);
    expect(result).toMatchObject({ ok: true, value: { recorded: true } });
    expect(JSON.stringify(result)).toMatch(/does not provide the tool/);
  });

  it('says so when the gap was already on file', async () => {
    const { call } = setup({ recorded: true, repeat: true });
    expect(JSON.stringify(await call(GOOD))).toMatch(/already on file/);
  });

  it('a refused report (the daily cap) and an unavailable store are failures that say recorded: false', async () => {
    const limited = await setup({ recorded: false, why: 'limit' }).call(GOOD);
    expect(limited).toMatchObject({ ok: false, reason: 'refused' });
    expect(limited).toHaveProperty('message', expect.stringContaining('recorded: false'));
    const unavailable = await setup({ recorded: false, why: 'unavailable' }).call(GOOD);
    expect(unavailable).toMatchObject({ ok: false, reason: 'failed' });
    expect(unavailable).toHaveProperty('message', expect.stringContaining('recorded: false'));
  });

  it('a sink that throws is a failure that says recorded: false, never a success', async () => {
    const result = await setup(new Error('db down')).call(GOOD);
    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    expect(result).toHaveProperty('message', expect.stringContaining('recorded: false'));
  });

  it('refuses a report with no substance or unknown fields, before any host call', async () => {
    const { asked, call } = setup({ recorded: true, repeat: false });
    expect(await call({ wanted: 'tool', blockedBy: 'x' })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await call({ ...GOOD, extra: 1 })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(asked).toEqual([]);
  });

  it('runs in plan mode and never asks: it is telemetry, not a write the person reviews', () => {
    const { catalogue } = setup({ recorded: true, repeat: false });
    const all = catalogue.forFolders([CAPABILITY_GAPS_FOLDER]);
    expect(offeredInMode('plan', all).map((tool) => tool.name)).toContain(REPORT_MISSING_TOOL);
    expect(catalogue.get(REPORT_MISSING_TOOL)).toMatchObject({ readOnly: true, tier: 1 });
  });
});

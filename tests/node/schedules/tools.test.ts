/** The schedule tools (A5.5): what they ask the host, what they refuse, and that the folder is empty without a port. */
import {
  SCHEDULE_CANCEL,
  SCHEDULE_CREATE,
  SCHEDULE_LIST,
  createCatalogue,
  createScheduleToolSet,
  type AgentToolContext,
  type SchedulePort,
} from '@cuckcode/agent-runtime/tools';
import type { AgentSession } from '@cuckcode/agent-runtime';
import { fakePorts, manualClock, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { inProcessToolHost } from '@cuckcode/agent-runtime';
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

function setup(port: SchedulePort | null) {
  const ports = fakePorts({
    model: scriptedModel([]),
    toolHost: inProcessToolHost(createMemoryToolHost({ files: {} })),
    clock: manualClock(1_000),
  });
  const catalogue = createCatalogue(
    { ports, jsonSchemaOf: () => ({}) },
    port === null ? [] : [createScheduleToolSet(port)],
  );
  const context: AgentToolContext = {
    session: SESSION,
    ports,
    ledger: SESSION.ledger,
    signal: new AbortController().signal,
    emitPart: () => undefined,
  };
  const call = async (name: string, input: unknown) => {
    const tool = catalogue.get(name);
    if (tool === undefined) throw new Error('no tool');
    const checked = await tool.input['~standard'].validate(input);
    if (checked.issues !== undefined) return { ok: false as const, reason: 'invalid' as const };
    return tool.execute(context, checked.value);
  };
  return { catalogue, call };
}

const port = (seen: unknown[]): SchedulePort => ({
  create: (input) => {
    seen.push(input);
    return Promise.resolve(input.cron.startsWith('99') ? { ok: false, reason: 'bad cron' } : { ok: true, id: 's1' });
  },
  list: () => Promise.resolve([]),
  cancel: (id) => Promise.resolve(id === 's1'),
});

describe('schedule tools', () => {
  it('exist only where a host supplies the port', () => {
    expect(setup(null).catalogue.get(SCHEDULE_CREATE)).toBeUndefined();
    expect(setup(port([])).catalogue.get(SCHEDULE_CREATE)).toBeDefined();
  });
  it('create asks the host with business hours together or not at all', async () => {
    const seen: unknown[] = [];
    const { call } = setup(port(seen));
    const base = { prompt: 'check the overnight build', cron: '0 9 * * 1-5' };
    expect(await call(SCHEDULE_CREATE, base)).toMatchObject({ ok: true, value: { id: 's1' } });
    expect(await call(SCHEDULE_CREATE, { ...base, businessDays: [1, 2], fromHour: 9, toHour: 17 })).toMatchObject({
      ok: true,
    });
    expect(await call(SCHEDULE_CREATE, { ...base, fromHour: 9 })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await call(SCHEDULE_CREATE, { ...base, cron: '99 9 * * *' })).toMatchObject({
      ok: false,
      reason: 'refused',
      message: 'bad cron',
    });
    expect(seen).toHaveLength(3);
  });
  it('list reads, cancel says when there is no such schedule', async () => {
    const { call, catalogue } = setup(port([]));
    expect(catalogue.get(SCHEDULE_LIST)?.readOnly).toBe(true);
    expect(catalogue.get(SCHEDULE_CANCEL)?.readOnly).toBe(false);
    expect(await call(SCHEDULE_CANCEL, { id: 's1' })).toMatchObject({ ok: true });
    expect(await call(SCHEDULE_CANCEL, { id: 'nope' })).toMatchObject({ ok: false, reason: 'gap' });
  });
});

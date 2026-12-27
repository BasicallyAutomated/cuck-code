/**
 * A3.25, machine notes, through the real tables (migration 0004) and the agent tools: an agent's note, written with
 * `note_fleet_machine` in one session, reaches ANOTHER session's `get_fleet_resources` marked AI-written with its
 * author and date; an edit keeps the old text in the note's history; a placed job hands the notes to its placer; a
 * caller who may not see the machine can neither read nor write its notes. A fresh service reads them back.
 * Mutant caught: an edit without history (`keepHistory: false`) loses the old text.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCatalogue } from '../../../packages/agent-runtime/src/tools/catalogue.ts';
import { GET_FLEET_RESOURCES, NOTE_FLEET_MACHINE } from '../../../packages/agent-runtime/src/tools/fleet/index.ts';
import type { FleetResourcesView } from '../../../packages/agent-runtime/src/tools/fleet/types.ts';
import type { AgentToolContext, AnyAgentTool } from '../../../packages/agent-runtime/src/tools/types.ts';
import { countingIds, fakePorts, scriptedModel } from '../../../packages/agent-runtime/src/testing/index.ts';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';

import { testDatabase, type TestDatabase } from './testing/database.ts';
import type { HostStats } from './host.ts';
import type { FleetNotesTables, NoteRules } from './notes.ts';
import { FleetPlacement } from './placement.ts';
import type { FleetPolicyTables } from './policy-repo.ts';
import type { FleetTables } from './repo.ts';
import type { FleetScheduleTables } from './schedules-repo.ts';
import type { FleetSlotsTables } from './slots-repo.ts';
import { FleetService } from './service.ts';

const GIB = 1024 ** 3;
const HUB: HostStats = { totalBytes: 64 * GIB, availableBytes: 40 * GIB, someAvg10: 0, fullAvg10: 0, cores: 16 };

const session = (id: string, title: string): AgentSession => ({
  id,
  projectId: 'p1',
  profile: 'code',
  mode: 'ask',
  parentId: null,
  subagent: null,
  title,
  status: 'idle',
  ledger: { kind: 'session', projectId: 'p1', sessionId: id },
  createdAt: 0,
  updatedAt: 0,
});

describe(`machine notes`, () => {
  let tdb: TestDatabase;
  beforeAll(async () => {
    tdb = await testDatabase();
  });
  afterAll(async () => tdb.close());

  function service(rules?: NoteRules): FleetService {
    const db = tdb.db;
    return new FleetService({
      db: db.$extendTables<FleetTables & FleetScheduleTables>(),
      policyDb: db.$extendTables<FleetPolicyTables>(),
      notesDb: db.$extendTables<FleetNotesTables>(),
      slotsDb: db.$extendTables<FleetSlotsTables>(),
      now: () => new Date(),
      hubStats: () => Promise.resolve(HUB),
      timers: false,
      ...(rules === undefined ? {} : { noteRules: rules }),
    });
  }

  function toolsFor(fleet: FleetService, userId: string, admin: boolean) {
    const placement = new FleetPlacement(fleet, { userId, fleetAdmin: admin }, countingIds(`t-${userId}`));
    const ports = fakePorts({ model: scriptedModel([]), placement });
    const tools = new Map<string, AnyAgentTool>(
      createCatalogue({ ports, jsonSchemaOf: () => ({}) }).tools.map((tool) => [tool.name, tool]),
    );
    const run = (agent: AgentSession): AgentToolContext => ({
      session: agent,
      ports,
      ledger: agent.ledger,
      signal: new AbortController().signal,
      emitPart: () => undefined,
    });
    return { tools, run, placement };
  }

  async function call<T>(tool: AnyAgentTool | undefined, context: AgentToolContext, input: unknown): Promise<T> {
    if (tool === undefined) throw new Error('tool not offered');
    const parsed = await tool.input['~standard'].validate(input);
    if ('issues' in parsed && parsed.issues !== undefined) throw new Error('invalid input');
    const result = await tool.execute(context, (parsed as { value: unknown }).value);
    if (!result.ok) throw new Error(`${result.reason}: ${result.message}`);
    return result.value as T;
  }

  it('an agent’s note reaches another session’s get_fleet_resources, and an edit keeps the old text', async () => {
    const fleet = service();
    await fleet.start();
    const first = toolsFor(fleet, 'ops', true);
    const second = toolsFor(fleet, 'ops', true);
    const writer = first.run(session('s-writer', 'nightly suite'));
    const reader = second.run(session('s-reader', 'release check'));

    const written = await call<{ id: string; revision: number }>(first.tools.get(NOTE_FLEET_MACHINE), writer, {
      machineId: 'hub',
      body: 'Browser tests time out once the load passes about 37.',
    });
    const seen = await call<FleetResourcesView>(second.tools.get(GET_FLEET_RESOURCES), reader, { machineId: 'hub' });
    const note = seen.machines[0]?.notes.find((entry) => entry.id === written.id);
    expect(note).toMatchObject({
      body: 'Browser tests time out once the load passes about 37.',
      aiWritten: true,
      by: 'agent · nightly suite',
      revision: 1,
    });
    expect(note?.date).toBe(new Date().toISOString().slice(0, 10));

    await call(first.tools.get(NOTE_FLEET_MACHINE), writer, {
      machineId: 'hub',
      noteId: written.id,
      revision: 1,
      body: 'Browser tests time out once the load passes about 37; run them on vega.',
    });
    const history = await fleet.noteHistory('hub', written.id);
    expect(history.revisions.map((revision) => revision.body)).toEqual([
      'Browser tests time out once the load passes about 37; run them on vega.',
      'Browser tests time out once the load passes about 37.',
    ]);
    expect(history.revisions.every((revision) => revision.editedBy.ai)).toBe(true);

    // An edit made on top of an older read is refused, and the note stays as it was.
    const stale = await second.tools.get(NOTE_FLEET_MACHINE)?.execute(reader, {
      machineId: 'hub',
      noteId: written.id,
      revision: 1,
      body: 'overwrite',
    });
    expect(stale?.ok).toBe(false);

    // A fresh service (a restart) reads the notes back from the tables.
    fleet.close();
    const again = service();
    await again.start();
    expect(again.notes.list('hub').map((entry) => entry.revision)).toContain(2);
    again.close();
  });

  it('hands the notes to whoever places work on the machine', async () => {
    const fleet = service();
    await fleet.start();
    const { placement } = toolsFor(fleet, 'ops', true);
    const ticket = await placement.place(
      {
        kind: 'job',
        ledger: { kind: 'project', projectId: 'p1' },
        resources: { memoryBytes: GIB, cpus: 1, gpu: false },
        machineId: 'hub',
        pinReason: 'it reads the hub’s own files',
        label: 'job',
      },
      new AbortController().signal,
    );
    expect(ticket.status.state).toBe('placed');
    expect(ticket.briefing).toContain('Notes on This machine');
    expect(ticket.briefing).toContain('AI-written');
    await placement.release(ticket.ticketId);
    fleet.close();
  });

  it('a caller who may not see the machine can neither read nor write its notes', async () => {
    const fleet = service();
    await fleet.start();
    const stranger = toolsFor(fleet, 'u9', false);
    const context = stranger.run(session('s-x', 'x'));
    const write = await stranger.tools
      .get(NOTE_FLEET_MACHINE)
      ?.execute(context, { machineId: 'hub', body: 'mine now' });
    expect(write).toMatchObject({ ok: false, reason: 'withheld' });
    const read = await stranger.tools.get(GET_FLEET_RESOURCES)?.execute(context, { machineId: 'hub' });
    expect(read).toMatchObject({ ok: false, reason: 'withheld' });
    fleet.close();
  });

  it('the history-less mutant loses the old text on an edit', async () => {
    const fleet = service({ keepHistory: false });
    await fleet.start();
    const note = await fleet.addNote('hub', 'No Docker here.', { id: 'u1', name: 'ana', ai: false });
    await fleet.editNote('hub', note.id, 'Docker since Tuesday.', { id: 'u1', name: 'ana', ai: false }, 1);
    const history = await fleet.noteHistory('hub', note.id);
    expect(history.revisions.map((revision) => revision.body)).not.toContain('No Docker here.');
    fleet.close();
  });
});
